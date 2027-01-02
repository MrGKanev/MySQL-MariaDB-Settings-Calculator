// Byte units
const MB = 1024 * 1024;
const GB = 1024 * MB;

// Constants
export const CONSTANTS = {
  // Memory allocation percentages
  BUFFER_POOL_PERCENTAGE: 0.7,
  LOG_BUFFER_PERCENTAGE: 0.01,

  // MyISAM is only used by legacy tables; InnoDB does not use key_buffer_size.
  KEY_BUFFER_SIZE: 16 * MB,
  // With MyISAM tables in use: a share of available memory for their indexes, taken
  // from the buffer pool so the total stays the same.
  MYISAM_KEY_BUFFER: { percentage: 0.1, min: 32 * MB, max: 4 * GB },

  // MariaDB query cache when opted in: small, because every write to a table empties
  // its entries and a large cache takes longer to invalidate under the global lock.
  QUERY_CACHE: { size: 64 * MB, smallServerSize: 32 * MB, smallServerMemoryGB: 4, limit: 1 * MB, maxCores: 4 },

  // Internal in-memory temporary tables: a share of available memory, clamped per profile.
  TMP_TABLE: {
    standard: { percentage: 0.01, min: 32 * MB, max: 256 * MB },
    analytics: { percentage: 0.02, min: 64 * MB, max: 1 * GB }
  },

  // Per-session buffers are allocated for each connection that needs them, so they
  // stay close to the server defaults instead of scaling with RAM.
  SESSION_BUFFERS: {
    standard: { sort: 1 * MB, join: 1 * MB, read: 256 * 1024, readRnd: 512 * 1024 },
    analytics: { sort: 4 * MB, join: 4 * MB, read: 1 * MB, readRnd: 2 * MB }
  },

  // Memory per connection beyond the session buffers (thread stack, net buffers).
  CONNECTION_OVERHEAD_BYTES: 1 * MB,

  // Redo log: MySQL's innodb_dedicated_server sizes it at half a GB per logical CPU, up to 16GB.
  REDO_LOG_PER_CORE: 512 * MB,
  MIN_REDO_LOG_SIZE: 256 * MB,
  MAX_REDO_LOG_SIZE: 16 * GB,

  // InnoDB settings
  FLUSH_LOG_AT_TRX_COMMIT: 1,
  FILE_PER_TABLE: 1,
  THREAD_CONCURRENCY: 0,

  // Connection settings
  CONNECTIONS_PER_GB: 100,

  // Minimum viable memory available to MySQL/MariaDB (GB)
  MIN_VIABLE_MEMORY_GB: 1,

  // CPU cores assumed when none are given
  DEFAULT_CPU_CORES: 4,
  MAX_CPU_CORES: 256,

  // Buffer limits (in bytes); MySQL 8.4 defaults innodb_log_buffer_size to 64MB
  MAX_LOG_BUFFER_SIZE: 64 * MB,

  // Performance scoring
  SCORE_WEIGHTS: {
    memoryAllocation: 20,
    bufferPoolSize: 20,
    logFileSize: 20,
    connections: 20,
    ioSettings: 20
  },

  // innodb_io_capacity is the IOPS budget for background flushing and depends on the
  // storage device, not on RAM. Benchmark the disk (e.g. fio) and adjust.
  STORAGE_IO_CAPACITY: {
    nvme: { capacity: 10000, max: 20000 },
    ssd: { capacity: 2000, max: 4000 },
    hdd: { capacity: 200, max: 400 }
  },

  // Server size thresholds (in GB) for tiered calculations
  SERVER_SIZE_THRESHOLDS: {
    VERY_LARGE: 128,
    LARGE: 64,
    MEDIUM_LARGE: 32,
    MEDIUM: 16,
    SMALL: 8,
    VERY_SMALL: 4
  },

  // Buffer pool percentages by server size (dedicated servers)
  DEDICATED_BUFFER_POOL_PERCENTAGES: {
    VERY_LARGE: 0.85,  // 128GB+
    LARGE: 0.80,       // 64-128GB
    MEDIUM_LARGE: 0.75, // 32-64GB
    MEDIUM: 0.72,      // 16-32GB
    SMALL: 0.70        // 8-16GB
  },

  // Buffer pool percentages for shared servers
  SHARED_BUFFER_POOL_PERCENTAGES: {
    VERY_LARGE: 0.65,
    LARGE: 0.60,
    MEDIUM: 0.65,
    SMALL: 0.50
  },

  // Connections per GB by server type
  CONNECTIONS_PER_GB_DEDICATED: {
    SMALL: 80,
    LARGE: 120,
    DEFAULT: 100
  },

  CONNECTIONS_PER_GB_SHARED: {
    SMALL: 60,
    LARGE: 80,
    DEFAULT: 75
  },

  // Max connections caps by server size
  MAX_CONNECTIONS_CAPS: {
    VERY_LARGE: 2000,
    LARGE: 1500,
    MEDIUM_LARGE: 1000,
    MEDIUM: 500,
    SMALL: 300
  },

  // Memory ratio thresholds
  DEDICATED_SERVER_THRESHOLD: 0.2, // < 20% reserved = dedicated

  // Calculation cache size
  CALCULATION_CACHE_SIZE: 15
};

// Helper functions
export function debounce(func, wait) {
  let timeout;
  return function executedFunction(...args) {
    const later = () => {
      clearTimeout(timeout);
      func(...args);
    };
    clearTimeout(timeout);
    timeout = setTimeout(later, wait);
  };
}

export function formatBytes(bytes) {
  const sizes = ["Bytes", "KB", "MB", "GB", "TB"];
  if (bytes === 0) return "0 Bytes";
  const i = parseInt(Math.floor(Math.log(bytes) / Math.log(1024)));
  return parseFloat((bytes / Math.pow(1024, i)).toFixed(2)) + " " + sizes[i];
}

function formatBytesDB(bytes, units) {
  if (bytes === 0) return '0';
  if (bytes >= 1073741824 && bytes % 1073741824 === 0) return (bytes / 1073741824) + units[0];
  if (bytes >= 1048576 && bytes % 1048576 === 0) return (bytes / 1048576) + units[1];
  if (bytes >= 1024 && bytes % 1024 === 0) return (bytes / 1024) + units[2];
  return bytes + (units[3] ?? '');
}

export const formatBytesMySQL = (bytes) => formatBytesDB(bytes, ['G', 'M', 'K', '']);
export const formatBytesPostgreSQL = (bytes) => formatBytesDB(bytes, ['GB', 'MB', 'kB', 'B']);

// PostgreSQL-specific constants
export const POSTGRESQL_CONSTANTS = {
  // Memory allocation percentages
  SHARED_BUFFERS_PERCENTAGE: 0.25,
  EFFECTIVE_CACHE_SIZE_PERCENTAGE: 0.75,
  WORK_MEM_BASE: 4 * 1024 * 1024, // 4MB base
  MAINTENANCE_WORK_MEM_PERCENTAGE: 0.05,
  WAL_BUFFERS_PERCENTAGE: 0.03,

  // Connection settings
  CONNECTIONS_PER_GB: 50,

  // WAL settings
  MAX_WAL_SIZE_DEFAULT: '1GB',
  MIN_WAL_SIZE_DEFAULT: '80MB',
  WAL_LEVEL_DEFAULT: 'replica',
  CHECKPOINT_COMPLETION_TARGET: 0.9,

  // Storage type costs
  RANDOM_PAGE_COST: {
    nvme: 1.1,
    ssd: 1.1,
    hdd: 4.0
  },
  EFFECTIVE_IO_CONCURRENCY: {
    nvme: 200,
    ssd: 200,
    hdd: 2
  },

  // Worker processes
  MAX_WORKER_PROCESSES: 8,
  MAX_PARALLEL_WORKERS_PER_GATHER: 2,
  MAX_PARALLEL_WORKERS: 4,
  MAX_PARALLEL_MAINTENANCE_WORKERS: 2,

  // Performance scoring
  SCORE_WEIGHTS: {
    memoryAllocation: 20,
    sharedBuffers: 20,
    walSettings: 20,
    connections: 20,
    queryPlanner: 20
  },

  // Connection caps by server size
  MAX_CONNECTIONS_CAPS: {
    VERY_LARGE: 1000,
    LARGE: 500,
    MEDIUM: 300,
    SMALL: 200
  },

  // Server size thresholds (in GB)
  SERVER_SIZE_THRESHOLDS: {
    VERY_LARGE: 128,
    LARGE: 64,
    MEDIUM: 16,
    SMALL: 4
  },

  // Calculation cache size
  CALCULATION_CACHE_SIZE: 15,

  // Minimum viable memory available to PostgreSQL (GB)
  MIN_VIABLE_MEMORY_GB: 1
};

export function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

export function convertGBToBytes(gb) {
  return gb * 1024 * 1024 * 1024;
}

export function convertBytesToGB(bytes) {
  return bytes / (1024 * 1024 * 1024);
}

// Validation functions
export function validateMemoryInputs(totalMemory, reservedMemory, otherTasksMemory) {
  const errors = [];
  
  if (totalMemory <= 0) {
    errors.push("Total memory must be greater than 0");
  }
  
  if (reservedMemory < 0) {
    errors.push("Reserved memory cannot be negative");
  }
  
  if (otherTasksMemory < 0) {
    errors.push("Other tasks memory cannot be negative");
  }
  
  if (totalMemory - reservedMemory - otherTasksMemory < CONSTANTS.MIN_VIABLE_MEMORY_GB) {
    errors.push(`At least ${CONSTANTS.MIN_VIABLE_MEMORY_GB} GB must remain available for the database after reserved and other-tasks memory`);
  }
  
  return errors;
}

// OS-specific optimizations
export function determineFlushMethod(osType = 'linux') {
  const flushMethods = {
    windows: 'unbuffered',
    macos: 'fsync',
    linux: 'O_DIRECT'
  };
  
  return flushMethods[osType] || flushMethods.linux;
}

// Storage type optimizations
export function getStorageOptimizations(storageType = 'ssd') {
  const optimizations = {
    nvme: { ioCapacity: CONSTANTS.STORAGE_IO_CAPACITY.nvme, flushNeighbors: 0 },
    ssd: { ioCapacity: CONSTANTS.STORAGE_IO_CAPACITY.ssd, flushNeighbors: 0 },
    hdd: { ioCapacity: CONSTANTS.STORAGE_IO_CAPACITY.hdd, flushNeighbors: 1 }
  };

  return optimizations[storageType] || optimizations.ssd;
}

/**
 * Logical CPU cores from the inputs, bounded to a sane range.
 */
export function normalizeCpuCores(cpuCores) {
  const cores = Math.floor(Number(cpuCores));
  return Number.isFinite(cores) && cores >= 1
    ? Math.min(cores, CONSTANTS.MAX_CPU_CORES)
    : CONSTANTS.DEFAULT_CPU_CORES;
}

// Performance calculation helpers
export function calculateBufferPoolInstances(bufferPoolSize, totalMemoryGB, cpuCores = CONSTANTS.DEFAULT_CPU_CORES) {
  if (bufferPoolSize <= 1 * GB) {
    return 1;
  }

  const bufferPoolGB = convertBytesToGB(bufferPoolSize);

  // For smaller servers, don't add overhead of multiple instances
  if (totalMemoryGB < 4) {
    return 1;
  }

  // Target ~1 instance per 1-2 GB; more instances than cores only add overhead; hard cap at 64
  let instances;

  if (bufferPoolGB >= 64) {
    instances = Math.ceil(bufferPoolGB);
  } else if (bufferPoolGB >= 32) {
    instances = Math.ceil(bufferPoolGB / 1.5);
  } else if (bufferPoolGB >= 16) {
    instances = Math.ceil(bufferPoolGB / 2);
  } else {
    instances = Math.min(Math.ceil(bufferPoolGB), 16);
  }

  return Math.max(1, Math.min(instances, cpuCores, 64));
}

/**
 * InnoDB I/O threads follow the CPU count: MySQL 8.4 defaults reads to half the
 * logical CPUs (at least 4); writes need fewer threads.
 */
export function calculateIOThreads(cpuCores) {
  return {
    read: clamp(Math.floor(cpuCores / 2), 4, 64),
    write: clamp(Math.ceil(cpuCores / 4), 4, 64)
  };
}

/**
 * Purge threads: one per four cores, between 1 and 4 (the MariaDB default and MySQL's
 * default above 16 cores). More only helps write-heavy servers with a long history list.
 */
export function calculatePurgeThreads(cpuCores) {
  return clamp(Math.floor(cpuCores / 4), 1, 4);
}

/**
 * Redo log size: half a GB per core, between 256MB and 16GB, and never larger than
 * the buffer pool, whose dirty pages are all the redo log has to cover.
 */
export function calculateRedoLogSize(cpuCores, bufferPoolSize) {
  const bySize = clamp(cpuCores * CONSTANTS.REDO_LOG_PER_CORE, CONSTANTS.MIN_REDO_LOG_SIZE, CONSTANTS.MAX_REDO_LOG_SIZE);
  const bufferPoolMb = Math.floor(bufferPoolSize / MB) * MB;
  return Math.min(bySize, Math.max(CONSTANTS.MIN_REDO_LOG_SIZE, bufferPoolMb));
}

/**
 * key_buffer_size: 16MB when only InnoDB is used, a share of available memory when
 * MyISAM tables are in use.
 */
export function calculateKeyBufferSize(availableMemoryBytes, hasMyisamTables = false) {
  if (!hasMyisamTables) return CONSTANTS.KEY_BUFFER_SIZE;
  const { percentage, min, max } = CONSTANTS.MYISAM_KEY_BUFFER;
  return Math.floor(clamp(availableMemoryBytes * percentage, min, max) / MB) * MB;
}

/**
 * Query cache size: only on MariaDB and only when opted in.
 */
export function calculateQueryCacheSize(inputs, availableMemoryGB) {
  if (inputs.dbEngine !== 'mariadb' || !inputs.queryCache) return 0;
  const { size, smallServerSize, smallServerMemoryGB } = CONSTANTS.QUERY_CACHE;
  return availableMemoryGB < smallServerMemoryGB ? smallServerSize : size;
}

/**
 * In-memory temporary table limit (tmp_table_size and max_heap_table_size).
 */
export function calculateTmpTableSize(availableMemoryBytes, profile = 'standard') {
  const { percentage, min, max } = CONSTANTS.TMP_TABLE[profile] || CONSTANTS.TMP_TABLE.standard;
  const size = clamp(Math.floor(availableMemoryBytes * percentage), min, max);
  return Math.floor(size / MB) * MB;
}

export function calculateTableSettings(totalMemoryGB, maxConnections) {
  return {
    definitionCache: totalMemoryGB > 8 ? 4096 : 2048,
    openCache: Math.floor(maxConnections * 4),
    openFilesLimit: Math.max(maxConnections * 10, 5000)
  };
}
