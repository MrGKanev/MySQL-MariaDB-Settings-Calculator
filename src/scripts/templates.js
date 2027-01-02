/**
 * Workload Templates for MySQL/MariaDB Configuration
 */

export const WORKLOAD_TEMPLATES = {
  oltp: {
    id: 'oltp',
    name: 'OLTP (Online Transaction Processing)',
    description: 'Optimized for many small, concurrent transactions with high consistency requirements',
    // Memory allocation
    innodb_buffer_pool_percentage: 0.7,
    
    // Connection settings
    max_connections_per_gb: 150, // Higher for concurrent users
    
    // Per-session buffers and temporary tables
    session_profile: 'standard',
    
    // InnoDB settings
    innodb_flush_log_at_trx_commit: 1, // Full ACID compliance
    
    characteristics: [
      'High concurrency with many simultaneous connections',
      'Small, quick transactions',
      'Frequent INSERT, UPDATE, DELETE operations',
      'Strong consistency requirements',
      'No query cache: frequent writes would invalidate it constantly'
    ]
  },

  olap: {
    id: 'olap',
    name: 'OLAP (Online Analytical Processing)',
    description: 'Optimized for complex analytical queries and data warehousing',
    // Memory allocation - more for buffer pool, less for connections
    innodb_buffer_pool_percentage: 0.75,
    
    // Connection settings
    max_connections_per_gb: 50, // Fewer concurrent users
    
    // Per-session buffers and temporary tables
    session_profile: 'analytics',
    
    // InnoDB settings
    innodb_flush_log_at_trx_commit: 2, // Slightly relaxed for performance
    
    characteristics: [
      'Complex queries with large result sets',
      'Heavy use of GROUP BY, ORDER BY, and aggregations',
      'Large temporary tables for intermediate results',
      'Batch processing and ETL operations',
      'Read-heavy workload with occasional bulk updates'
    ]
  },

  mixed: {
    id: 'mixed',
    name: 'Mixed Workload',
    description: 'Balanced settings for applications with both transactional and analytical workloads',
    // Balanced memory allocation
    innodb_buffer_pool_percentage: 0.75,
    
    // Moderate connection settings
    max_connections_per_gb: 100,
    
    // Per-session buffers and temporary tables
    session_profile: 'standard',
    
    // Balanced InnoDB settings
    innodb_flush_log_at_trx_commit: 1,
    
    characteristics: [
      'Mix of transactional and reporting queries',
      'Variable query complexity',
      'Moderate concurrency levels',
      'Both real-time and batch processing needs'
    ]
  },

  webserver: {
    id: 'webserver',
    name: 'Web Server',
    description: 'Optimized for web applications with database backend',
    // Leave more memory for web server
    innodb_buffer_pool_percentage: 0.65,
    
    // High connection count for web traffic
    max_connections_per_gb: 120,
    
    // Per-session buffers and temporary tables
    session_profile: 'standard',
    
    // Standard InnoDB settings
    innodb_flush_log_at_trx_commit: 1,
    
    characteristics: [
      'High number of concurrent connections',
      'Relatively simple queries',
      'Frequent identical or similar queries',
      'Memory shared with web server processes',
      'Session and cache table usage'
    ]
  },

  smallserver: {
    id: 'smallserver',
    name: 'Small VPS Server',
    description: 'Conservative settings for small VPS environments with limited resources',
    // Conservative memory usage
    innodb_buffer_pool_percentage: 0.5, // Only 50% of available memory
    
    // Limited connections
    max_connections_per_gb: 80,
    
    // Per-session buffers and temporary tables
    session_profile: 'standard',
    
    // Conservative InnoDB settings
    innodb_flush_log_at_trx_commit: 2, // Slightly relaxed for performance
    
    characteristics: [
      'Limited server resources',
      'Shared hosting environment',
      'Low to moderate traffic',
      'Memory conservation is priority',
      'Simplified configuration for stability'
    ]
  }
};

/**
 * Template Manager Class
 */
export class TemplateManager {
  constructor() {
    this.currentTemplate = null;
  }

  /**
   * Get all available templates
   */
  getTemplates() {
    return WORKLOAD_TEMPLATES;
  }

  /**
   * Get a specific template by name
   */
  getTemplate(templateName) {
    if (templateName === 'custom' || !templateName) {
      return null;
    }
    return WORKLOAD_TEMPLATES[templateName] || null;
  }

  /**
   * Set current template
   */
  setTemplate(templateName) {
    this.currentTemplate = templateName === 'custom' ? null : templateName;
    return this.getTemplate(templateName);
  }

  /**
   * Get current template settings
   */
  getCurrentTemplate() {
    return this.currentTemplate ? WORKLOAD_TEMPLATES[this.currentTemplate] : null;
  }

}

// Export singleton instance
export const templateManager = new TemplateManager();