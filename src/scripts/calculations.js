import { CONSTANTS, calculateKeyBufferSize, calculateQueryCacheSize, validateMemoryInputs, determineFlushMethod, getStorageOptimizations, calculateBufferPoolInstances, calculateIOThreads, calculatePurgeThreads, calculateRedoLogSize, calculateTmpTableSize, calculateTableSettings, normalizeCpuCores, convertGBToBytes, convertBytesToGB, formatBytes } from './utils.js';

/**
 * Recommendation message constants for better maintainability
 */
const RECOMMENDATION_MESSAGES = {
  // Log file messages
  INCREASE_LOG_FILE: "The redo log is small for this buffer pool. Size it to hold about an hour of peak writes: measure how far the log sequence number grows in a busy hour (Innodb_redo_log_current_lsn on MySQL, Innodb_lsn_current on MariaDB) and use that as innodb_redo_log_capacity / innodb_log_file_size.",

  // Server-specific messages
  LARGE_SERVER_BUFFER_POOL: "For servers with 16GB+ RAM dedicated primarily to MySQL, consider allocating 70-80% of memory to innodb_buffer_pool_size for optimal performance.",

  // Default message
  OPTIMIZED_CONFIG: "Your MySQL/MariaDB configuration is well optimized for your hardware. Monitor cache hit ratios and query performance to fine-tune further based on your specific workload patterns."
};

/**
 * Core MySQL/MariaDB calculations
 */
export class MySQLCalculator {
  constructor() {
    this.lastInputs = {};
    this.lastResults = {};
    this.calculationCache = new Map();
  }

  /**
   * Main calculation method with smart recalculation
   */
  calculate(inputs, templateSettings = null) {
    const inputHash = this.hashInputs(inputs);
    const templateHash = templateSettings ? JSON.stringify(templateSettings) : 'none';
    const cacheKey = `${inputHash}-${templateHash}`;

    // Check if we can reuse previous calculations
    if (this.calculationCache.has(cacheKey)) {
      return this.calculationCache.get(cacheKey);
    }

    const results = this.performCalculations(inputs, templateSettings);
    
    // Cache results (keep only last N calculations for better slider responsiveness)
    if (this.calculationCache.size >= CONSTANTS.CALCULATION_CACHE_SIZE) {
      const firstKey = this.calculationCache.keys().next().value;
      this.calculationCache.delete(firstKey);
    }
    this.calculationCache.set(cacheKey, results);

    return results;
  }

  /**
   * Hash inputs to detect changes
   */
  hashInputs(inputs) {
    return JSON.stringify(inputs);
  }

  /**
   * Validate inputs before calculation
   */
  validateInputs(inputs) {
    const { totalMemory, reservedMemory, otherTasksMemory } = inputs;
    return validateMemoryInputs(totalMemory, reservedMemory, otherTasksMemory);
  }

  /**
   * Perform the actual MySQL calculations
   */
  performCalculations(inputs, templateSettings) {
    const { totalMemory, reservedMemory, otherTasksMemory, osType, storageType } = inputs;
    const cpuCores = normalizeCpuCores(inputs.cpuCores);

    // Calculate available memory with safeguard
    const availableMemory = Math.max(CONSTANTS.MIN_VIABLE_MEMORY_GB, totalMemory - reservedMemory - otherTasksMemory);
    const availableMemoryBytes = convertGBToBytes(availableMemory);

    // Get storage optimizations
    const storageOpts = getStorageOptimizations(storageType);
    
    // Base calculations (before template modifications)
    let calculations = this.calculateBaseSettings(availableMemory, availableMemoryBytes, totalMemory, storageOpts, inputs, templateSettings, cpuCores);
    
    // Apply template settings if provided
    if (templateSettings) {
      calculations = this.applyTemplateSettings(calculations, templateSettings, availableMemory, availableMemoryBytes, totalMemory, cpuCores);
    }

    // Add OS-specific settings
    calculations.innodb_flush_method = determineFlushMethod(osType);
    
    // Add derived settings
    calculations = this.calculateDerivedSettings(calculations, totalMemory, cpuCores);

    // Store for performance score calculation
    const results = {
      inputs: { ...inputs, cpuCores, availableMemory },
      calculations,
      validationErrors: this.validateInputs(inputs)
    };

    return results;
  }

  /**
   * Determine if this is likely a dedicated database server
   */
  isDedicatedDatabaseServer(inputs, templateSettings) {
    const { totalMemory, reservedMemory, otherTasksMemory } = inputs;
    const memoryReservedRatio = (reservedMemory + otherTasksMemory) / totalMemory;
    
    // Consider it dedicated if:
    // 1. Very little memory reserved for other tasks (< 20%)
    // 2. Template suggests dedicated usage (OLTP, OLAP, not web server)
    // 3. Large server (>= 8GB) with minimal other allocations
    
    const isLowReservation = memoryReservedRatio < 0.2;
    const isLargeServer = totalMemory >= 8;
    const isDedicatedTemplate = Boolean(templateSettings) &&
      ['oltp', 'olap', 'mixed'].includes(templateSettings.id);
    
    return (isLowReservation && isLargeServer) || isDedicatedTemplate;
  }

  /**
   * Calculate optimal buffer pool percentage based on server characteristics
   * Uses centralized constants for maintainability
   */
  calculateOptimalBufferPoolPercentage(totalMemory, availableMemory, isDedicated, templateSettings) {
    const { SERVER_SIZE_THRESHOLDS, DEDICATED_BUFFER_POOL_PERCENTAGES, SHARED_BUFFER_POOL_PERCENTAGES } = CONSTANTS;

    // Base percentage from research: 70-88% for dedicated servers, 75-88% for 64GB+
    let bufferPoolPercentage = CONSTANTS.BUFFER_POOL_PERCENTAGE;

    if (isDedicated) {
      // For dedicated database servers, use higher percentages as recommended
      if (totalMemory >= SERVER_SIZE_THRESHOLDS.VERY_LARGE) {
        bufferPoolPercentage = DEDICATED_BUFFER_POOL_PERCENTAGES.VERY_LARGE;
      } else if (totalMemory >= SERVER_SIZE_THRESHOLDS.LARGE) {
        bufferPoolPercentage = DEDICATED_BUFFER_POOL_PERCENTAGES.LARGE;
      } else if (totalMemory >= SERVER_SIZE_THRESHOLDS.MEDIUM_LARGE) {
        bufferPoolPercentage = DEDICATED_BUFFER_POOL_PERCENTAGES.MEDIUM_LARGE;
      } else if (totalMemory >= SERVER_SIZE_THRESHOLDS.MEDIUM) {
        bufferPoolPercentage = DEDICATED_BUFFER_POOL_PERCENTAGES.MEDIUM;
      } else if (totalMemory >= SERVER_SIZE_THRESHOLDS.SMALL) {
        bufferPoolPercentage = DEDICATED_BUFFER_POOL_PERCENTAGES.SMALL;
      }
    } else {
      // For shared servers, be more conservative
      if (totalMemory > SERVER_SIZE_THRESHOLDS.LARGE) {
        bufferPoolPercentage = SHARED_BUFFER_POOL_PERCENTAGES.VERY_LARGE;
      } else if (totalMemory > SERVER_SIZE_THRESHOLDS.MEDIUM_LARGE) {
        bufferPoolPercentage = SHARED_BUFFER_POOL_PERCENTAGES.LARGE;
      } else if (totalMemory > SERVER_SIZE_THRESHOLDS.MEDIUM) {
        bufferPoolPercentage = SHARED_BUFFER_POOL_PERCENTAGES.MEDIUM;
      } else if (totalMemory <= SERVER_SIZE_THRESHOLDS.VERY_SMALL) {
        bufferPoolPercentage = SHARED_BUFFER_POOL_PERCENTAGES.SMALL;
      }
    }

    // Additional workload-based adjustments
    if (templateSettings) {
      const templateName = templateSettings.id;

      // Read-heavy workloads benefit from larger buffer pools
      if (templateName === 'olap') {
        bufferPoolPercentage = Math.min(DEDICATED_BUFFER_POOL_PERCENTAGES.LARGE, bufferPoolPercentage + 0.05);
      }

      // Web servers typically share resources, so be more conservative
      if (templateName === 'webserver') {
        bufferPoolPercentage = Math.max(SHARED_BUFFER_POOL_PERCENTAGES.SMALL, bufferPoolPercentage - 0.10);
      }

      // Small servers should always be conservative
      if (templateName === 'smallserver') {
        bufferPoolPercentage = SHARED_BUFFER_POOL_PERCENTAGES.SMALL;
      }
    }

    return bufferPoolPercentage;
  }

  /**
   * Calculate base MySQL settings without template modifications
   */
  calculateBaseSettings(availableMemory, availableMemoryBytes, totalMemory, storageOpts, inputs, templateSettings, cpuCores) {
    // Determine if this is a dedicated database server
    const isDedicated = this.isDedicatedDatabaseServer(inputs, templateSettings);
    
    // Calculate optimal buffer pool percentage
    const bufferPoolPercentage = this.calculateOptimalBufferPoolPercentage(
      totalMemory, 
      availableMemory, 
      isDedicated, 
      templateSettings
    );

    // Smart connections per GB based on server characteristics
    // Research shows: connection pools typically need 100-500 connections max
    // 1500+ is "uncommonly high"; each connection uses ~196KB + per-query buffers
    let connectionsPerGB = CONSTANTS.CONNECTIONS_PER_GB;

    if (isDedicated) {
      // Dedicated servers can handle more connections per GB
      if (totalMemory < 4) {
        connectionsPerGB = 80;
      } else if (totalMemory > 32) {
        connectionsPerGB = 120; // Large dedicated servers
      } else {
        connectionsPerGB = 100; // Standard dedicated servers
      }
    } else {
      // Shared servers should be more conservative
      if (totalMemory < 4) {
        connectionsPerGB = 60; // Very conservative for small shared
      } else if (totalMemory > 32) {
        connectionsPerGB = 80; // Conservative for large shared
      } else {
        connectionsPerGB = 75; // Conservative for medium shared
      }
    }

    // Calculate base connections, then apply realistic caps
    let maxConnections = Math.floor(availableMemory * connectionsPerGB);

    // Apply realistic connection caps based on server size
    // Research: typical workloads need 100-500 connections, rarely more than 1500
    if (totalMemory >= 128) {
      maxConnections = Math.min(maxConnections, 2000); // Cap at 2000 for very large servers
    } else if (totalMemory >= 64) {
      maxConnections = Math.min(maxConnections, 1500); // Cap at 1500 for large servers
    } else if (totalMemory >= 32) {
      maxConnections = Math.min(maxConnections, 1000); // Cap at 1000 for medium servers
    } else if (totalMemory >= 16) {
      maxConnections = Math.min(maxConnections, 500); // Cap at 500 for smaller servers
    } else {
      maxConnections = Math.min(maxConnections, 300); // Cap at 300 for small servers
    }

    const sessionProfile = templateSettings?.session_profile || 'standard';
    const sessionBuffers = CONSTANTS.SESSION_BUFFERS[sessionProfile] || CONSTANTS.SESSION_BUFFERS.standard;
    const keyBufferSize = calculateKeyBufferSize(availableMemoryBytes, inputs.myisamTables);
    const queryCacheSize = calculateQueryCacheSize(inputs, availableMemory);
    // MyISAM index cache and query cache come out of the buffer pool's share
    const bufferPoolSize = Math.floor(availableMemoryBytes * bufferPoolPercentage) - (keyBufferSize - CONSTANTS.KEY_BUFFER_SIZE) - queryCacheSize;

    const calculations = {
      // Core InnoDB settings with improved buffer pool calculation
      innodb_buffer_pool_size: bufferPoolSize,
      innodb_log_buffer_size: Math.min(
        Math.floor(availableMemoryBytes * CONSTANTS.LOG_BUFFER_PERCENTAGE / (1024 * 1024)) * 1024 * 1024,
        CONSTANTS.MAX_LOG_BUFFER_SIZE
      ),
      innodb_flush_log_at_trx_commit: CONSTANTS.FLUSH_LOG_AT_TRX_COMMIT,
      innodb_file_per_table: CONSTANTS.FILE_PER_TABLE,
      innodb_thread_concurrency: CONSTANTS.THREAD_CONCURRENCY,
      innodb_flush_neighbors: storageOpts.flushNeighbors,

      // Connection settings adjusted for dedicated vs shared, with realistic caps
      max_connections: maxConnections,

      // MyISAM index cache: small unless the server has MyISAM tables
      key_buffer_size: keyBufferSize,

      // Query cache: off unless opted in on MariaDB (removed from MySQL 8.0)
      query_cache_size: queryCacheSize,

      // In-memory temporary tables; each one can grow to this size
      tmp_table_size: calculateTmpTableSize(availableMemoryBytes, sessionProfile),

      // Background flushing IOPS budget from the storage type
      innodb_io_capacity: storageOpts.ioCapacity.capacity,
      innodb_io_capacity_max: storageOpts.ioCapacity.max,

      // Per-session buffers: allocated per connection, so they stay near the defaults
      sort_buffer_size: sessionBuffers.sort,
      read_buffer_size: sessionBuffers.read,
      read_rnd_buffer_size: sessionBuffers.readRnd,
      join_buffer_size: sessionBuffers.join
    };

    // Redo log from the CPU count (MySQL's innodb_dedicated_server rule), bounded by the buffer pool
    calculations.innodb_log_file_size = calculateRedoLogSize(cpuCores, bufferPoolSize);

    return calculations;
  }

  /**
   * Apply template settings to base calculations
   */
  applyTemplateSettings(baseCalculations, templateSettings, availableMemory, availableMemoryBytes, totalMemory, cpuCores) {
    const calculations = { ...baseCalculations };

    // Apply template percentages
    if (templateSettings.innodb_buffer_pool_percentage) {
      calculations.innodb_buffer_pool_size = Math.floor(
        availableMemoryBytes * templateSettings.innodb_buffer_pool_percentage
      ) - (calculations.key_buffer_size - CONSTANTS.KEY_BUFFER_SIZE) - calculations.query_cache_size;
      calculations.innodb_log_file_size = calculateRedoLogSize(cpuCores, calculations.innodb_buffer_pool_size);
    }

    if (templateSettings.max_connections_per_gb) {
      let maxConnections = Math.floor(
        availableMemory * templateSettings.max_connections_per_gb
      );

      // Apply realistic caps based on server size (same as base calculation)
      if (totalMemory >= 128) {
        maxConnections = Math.min(maxConnections, 2000);
      } else if (totalMemory >= 64) {
        maxConnections = Math.min(maxConnections, 1500);
      } else if (totalMemory >= 32) {
        maxConnections = Math.min(maxConnections, 1000);
      } else if (totalMemory >= 16) {
        maxConnections = Math.min(maxConnections, 500);
      } else {
        maxConnections = Math.min(maxConnections, 300);
      }

      calculations.max_connections = maxConnections;
    }

    if (templateSettings.innodb_flush_log_at_trx_commit !== undefined) {
      calculations.innodb_flush_log_at_trx_commit = templateSettings.innodb_flush_log_at_trx_commit;
    }

    return calculations;
  }

  /**
   * Calculate derived settings based on main calculations
   */
  calculateDerivedSettings(calculations, totalMemory, cpuCores) {
    const enhanced = { ...calculations };

    // Buffer pool instances: reduce contention on larger pools, never more than the cores
    enhanced.innodb_buffer_pool_instances = calculateBufferPoolInstances(
      calculations.innodb_buffer_pool_size,
      totalMemory,
      cpuCores
    );

    // I/O and purge threads scale with the CPU count
    const ioThreads = calculateIOThreads(cpuCores);
    enhanced.innodb_read_io_threads = ioThreads.read;
    enhanced.innodb_write_io_threads = ioThreads.write;
    enhanced.innodb_purge_threads = calculatePurgeThreads(cpuCores);

    // MySQL defaults page cleaners to the number of buffer pool instances
    enhanced.innodb_page_cleaners = enhanced.innodb_buffer_pool_instances;

    // MariaDB thread pool: one thread group per CPU core
    enhanced.thread_pool_size = cpuCores;

    // Table settings
    const tableSettings = calculateTableSettings(totalMemory, calculations.max_connections);
    enhanced.table_definition_cache = tableSettings.definitionCache;
    enhanced.table_open_cache = tableSettings.openCache;
    enhanced.open_files_limit = tableSettings.openFilesLimit;

    // Performance schema setting - enable for servers with adequate memory
    enhanced.performance_schema = totalMemory >= 4 ? 1 : 0;

    // Thread cache - scale with expected connections
    enhanced.thread_cache_size = Math.min(256, Math.max(8, Math.floor(calculations.max_connections * 0.1)));

    // Max allowed packet - larger for modern applications
    enhanced.max_allowed_packet = totalMemory >= 8 ? '32M' : '16M';

    // Adaptive hash index: OFF by default in MySQL 8.4 and MariaDB 10.5+, because its
    // latch contention often costs more than it saves. Enable only after measuring.
    enhanced.innodb_adaptive_hash_index = 0;

    // Change buffering: MySQL 8.4 defaults to none (deprecated); MariaDB 11.0 removed it
    enhanced.innodb_change_buffering = 'none';

    // Doublewrite buffer protects against torn pages; keep it on
    enhanced.innodb_doublewrite = 1;

    return enhanced;
  }

  /**
   * Calculate performance score based on current settings
   */
  calculatePerformanceScore(results) {
    const { inputs, calculations } = results;
    const { totalMemory, availableMemory } = inputs;

    const scores = {
      memoryAllocation: this.scoreMemoryAllocation(totalMemory, availableMemory),
      bufferPoolSize: this.scoreBufferPoolSize(calculations.innodb_buffer_pool_size, availableMemory, totalMemory),
      logFileSize: this.scoreLogFileSize(calculations.innodb_log_file_size, calculations.innodb_buffer_pool_size),
      connections: this.scoreConnections(calculations.max_connections, availableMemory, totalMemory),
      ioSettings: this.scoreIOSettings(calculations, inputs)
    };

    const totalScore = Object.values(scores).reduce((sum, score) => sum + score, 0);

    return {
      totalScore,
      scores,
      recommendations: this.generateRecommendations(scores, inputs, calculations)
    };
  }

  scoreMemoryAllocation(totalMemory, availableMemory) {
    const memoryRatio = availableMemory / totalMemory;
    // Better scoring for higher memory allocation ratios
    if (memoryRatio >= 0.8) return CONSTANTS.SCORE_WEIGHTS.memoryAllocation;
    if (memoryRatio >= 0.6) return Math.round(memoryRatio * 25);
    return Math.round(memoryRatio * 20);
  }

  scoreBufferPoolSize(bufferPoolSize, availableMemory, totalMemory) {
    const availableBytes = convertGBToBytes(availableMemory);
    const bufferPoolRatio = bufferPoolSize / availableBytes;
    
    // Optimal range is 70-80% for dedicated servers, 50-70% for shared
    let optimalRange = [0.70, 0.80];
    if (totalMemory <= 4) {
      optimalRange = [0.50, 0.70]; // More conservative for small servers
    }
    
    const [minOptimal, maxOptimal] = optimalRange;
    const midOptimal = (minOptimal + maxOptimal) / 2;
    
    if (bufferPoolRatio >= minOptimal && bufferPoolRatio <= maxOptimal) {
      return CONSTANTS.SCORE_WEIGHTS.bufferPoolSize;
    }
    
    const deviation = Math.abs(midOptimal - bufferPoolRatio);
    return Math.max(0, Math.round(CONSTANTS.SCORE_WEIGHTS.bufferPoolSize - (deviation * 40)));
  }

  scoreLogFileSize(logFileSize, bufferPoolSize) {
    // The redo log should cover a meaningful share of the buffer pool (at least 1GB or a quarter of it)
    const target = Math.min(1024 ** 3, bufferPoolSize / 4);
    if (logFileSize >= target) return CONSTANTS.SCORE_WEIGHTS.logFileSize;
    return Math.max(0, Math.round(CONSTANTS.SCORE_WEIGHTS.logFileSize * (logFileSize / target)));
  }

  scoreConnections(maxConnections, availableMemory, totalMemory) {
    const connectionsPerGB = maxConnections / availableMemory;
    
    // Optimal ranges depend on server size and expected usage
    let optimalRange = [80, 120];
    if (totalMemory <= 4) {
      optimalRange = [50, 80];
    } else if (totalMemory >= 32) {
      optimalRange = [100, 150];
    }
    
    const [minOptimal, maxOptimal] = optimalRange;
    
    if (connectionsPerGB >= minOptimal && connectionsPerGB <= maxOptimal) {
      return CONSTANTS.SCORE_WEIGHTS.connections;
    }
    
    if (connectionsPerGB > maxOptimal) {
      return Math.max(0, CONSTANTS.SCORE_WEIGHTS.connections - Math.floor((connectionsPerGB - maxOptimal) / 10));
    }
    
    return Math.max(0, Math.round(CONSTANTS.SCORE_WEIGHTS.connections * (connectionsPerGB / minOptimal)));
  }

  scoreIOSettings(calculations, inputs) {
    // io_capacity comes from the storage type; score how well the thread counts use the CPUs
    const cpuCores = normalizeCpuCores(inputs.cpuCores);
    const expected = calculateIOThreads(cpuCores);
    const threadRatio = Math.min(1,
      (calculations.innodb_read_io_threads + calculations.innodb_write_io_threads) / (expected.read + expected.write));
    const ioCapacityScore = calculations.innodb_io_capacity > 0 ? 10 : 0;
    return Math.round(ioCapacityScore + threadRatio * 10);
  }

  generateRecommendations(scores, inputs, calculations) {
    const recommendations = [];
    const { availableMemory, totalMemory } = inputs;

    // Warning for unrealistic connection counts
    if (calculations.max_connections > 1500) {
      recommendations.push("WARNING: Connection counts above 1500 are uncommonly high. Each connection uses ~196KB + per-query buffers. Consider using connection pooling at the application level to reduce server-side connections.");
    } else if (calculations.max_connections > 1000) {
      recommendations.push("NOTE: Your connection count is high. Verify this aligns with your actual concurrent user requirements. Connection pooling is recommended for most applications.");
    }

    // Worst case: every connection allocates its session buffers at the same time
    const perConnection = calculations.sort_buffer_size + calculations.join_buffer_size +
      calculations.read_buffer_size + calculations.read_rnd_buffer_size + CONSTANTS.CONNECTION_OVERHEAD_BYTES;
    const worstCase = calculations.innodb_buffer_pool_size + calculations.innodb_log_buffer_size +
      calculations.key_buffer_size + calculations.max_connections * perConnection;
    if (worstCase > convertGBToBytes(availableMemory)) {
      recommendations.push(`WARNING: If all ${calculations.max_connections} connections allocate their session buffers at once, MySQL could use about ${formatBytes(worstCase)}, more than the ${availableMemory}GB available to it. Lower max_connections or pool connections in the application.`);
    }

    if (calculations.query_cache_size > 0 && normalizeCpuCores(inputs.cpuCores) > CONSTANTS.QUERY_CACHE.maxCores) {
      recommendations.push(`WARNING: The query cache is on with ${normalizeCpuCores(inputs.cpuCores)} CPU cores. Every query takes its global lock, so on more than ${CONSTANTS.QUERY_CACHE.maxCores} cores it usually slows the server down. Check Qcache_hits against Com_select and turn it off if hits are low.`);
    }

    // Warning about buffer pool instances ratio
    const bufferPoolGB = convertBytesToGB(calculations.innodb_buffer_pool_size);
    const expectedInstances = calculateBufferPoolInstances(calculations.innodb_buffer_pool_size, totalMemory, normalizeCpuCores(inputs.cpuCores));
    if (calculations.innodb_buffer_pool_instances < expectedInstances * 0.5 && bufferPoolGB >= 16) {
      recommendations.push(`WARNING: Your buffer pool has ${calculations.innodb_buffer_pool_instances} instances for ${bufferPoolGB.toFixed(1)}GB. Research recommends 1 instance per 1-2GB of buffer pool (${expectedInstances} instances) to reduce contention on larger servers.`);
    }

    // Large server specific recommendations
    if (totalMemory >= 64) {
      const bufferPoolRatio = calculations.innodb_buffer_pool_size / convertGBToBytes(availableMemory);
      if (bufferPoolRatio < 0.75) {
        recommendations.push("NOTE: For dedicated servers with 64GB+ RAM, research shows 75-88% buffer pool allocation is optimal. The old '70% rule' wastes memory on large servers.");
      }
    }

    if (scores.memoryAllocation < 15) {
      const memoryRatio = availableMemory / totalMemory;
      if (memoryRatio < 0.6) {
        recommendations.push("Consider allocating more memory to MySQL by reducing reserved memory or memory for other tasks. For dedicated database servers with 64GB+, aim for 75-85% of total memory available for MySQL.");
      } else {
        recommendations.push("Your memory allocation is reasonable, but could be optimized further for better performance.");
      }
    }

    // Buffer pool size recommendations
    if (scores.bufferPoolSize < 15) {
      const bufferPoolRatio = calculations.innodb_buffer_pool_size / convertGBToBytes(availableMemory);
      if (bufferPoolRatio < 0.6) {
        const recommendation = totalMemory >= 64
          ? "Increase innodb_buffer_pool_size to 75-85% of available memory for large dedicated servers (64GB+), or 60-70% for shared servers."
          : "Increase innodb_buffer_pool_size to 70-80% of available memory for dedicated database servers, or 60-70% for shared servers.";
        recommendations.push(recommendation + " This is the most critical MySQL performance setting.");
      } else if (bufferPoolRatio > 0.88) {
        recommendations.push("Your innodb_buffer_pool_size may be too large. Consider reducing it to 75-85% of available memory to leave space for other MySQL operations and OS processes.");
      }
    }

    // Log file size recommendations
    if (scores.logFileSize < 15) {
      recommendations.push(RECOMMENDATION_MESSAGES.INCREASE_LOG_FILE);
    }

    // Connection settings recommendations
    if (scores.connections < 15) {
      const connectionsPerGB = calculations.max_connections / availableMemory;
      if (connectionsPerGB > 150) {
        recommendations.push("Your max_connections setting may be too high for available memory. Each connection uses memory; consider reducing connections or implementing connection pooling.");
      } else if (calculations.max_connections < 100 && totalMemory >= 8) {
        recommendations.push("Consider increasing max_connections based on your actual concurrent user requirements and available memory.");
      }
    }

    // I/O settings recommendations
    if (scores.ioSettings < 15) {
      recommendations.push("Set innodb_read_io_threads and innodb_write_io_threads from the server's CPU count, and innodb_io_capacity from a benchmark of the disk (for example with fio).");
    }

    // Additional server-specific recommendations
    recommendations.push(
      ...this.getServerSpecificRecommendations(calculations, totalMemory)
    );

    // Default recommendation if no issues found
    if (recommendations.length === 0) {
      recommendations.push(RECOMMENDATION_MESSAGES.OPTIMIZED_CONFIG);
    }

    return recommendations;
  }

  /**
   * Get server-specific recommendations
   */
  getServerSpecificRecommendations(calculations, totalMemory) {
    const recommendations = [];

    if (totalMemory >= 16 && calculations.innodb_buffer_pool_size / convertGBToBytes(totalMemory) < 0.6) {
      recommendations.push(RECOMMENDATION_MESSAGES.LARGE_SERVER_BUFFER_POOL);
    }

    return recommendations;
  }
}

// Export singleton instance
export const mysqlCalculator = new MySQLCalculator();