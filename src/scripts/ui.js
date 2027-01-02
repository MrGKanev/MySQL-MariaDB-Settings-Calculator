import { normalizeSoftware, getPostgresqlVersion, getMySQLSettingName, MYSQL_DEFAULT_SOFTWARE, POSTGRESQL_DEFAULT_SOFTWARE } from './database-versions.js';
import { domCache } from './dom-cache.js';
import { formatBytes, debounce, CONSTANTS } from './utils.js';
import { mysqlCalculator } from './calculations.js';
import { postgresqlCalculator } from './pg-calculations.js';
import { templateManager } from './templates.js';
import { PG_WORKLOAD_TEMPLATES } from './pg-templates.js';
import { configGenerator } from './config-generator.js';

/**
 * UI Manager - Handles all user interface interactions and updates
 */
export class UIManager {
  constructor() {
    this.isInitialized = false;
    this.currentResults = null;
    this.currentDbType = 'mysql';
    this.loadingStates = new Set();
    this.debouncedCalculate = debounce(this.performCalculation.bind(this), 150);
  }

  /**
   * Initialize the UI manager
   */
  async initialize() {
    if (this.isInitialized) return;

    try {
      // Initialize DOM cache first
      domCache.initialize();

      // Read initial db type from body data attribute
      this.currentDbType = document.body.dataset.dbType || 'mysql';

      // Setup event listeners
      this.setupEventListeners();

      // Setup slider synchronization
      this.setupSliderSync();

      // Set current year in footer
      domCache.setText('currentYear', new Date().getFullYear().toString());

      // Load configuration from URL if available
      this.loadConfigFromURL();

      // Perform initial calculation
      await this.performCalculation();

      this.isInitialized = true;
    } catch (error) {
      console.error('Error initializing UI Manager:', error);
      this.showError('Failed to initialize calculator. Please refresh the page.');
    }
  }

  /**
   * Setup event listeners for all interactive elements
   */
  setupEventListeners() {
    // Template selection
    domCache.addEventListener('workloadTemplate', 'change', (e) => {
      this.handleTemplateChange(e.target.value);
    });

    // Memory input changes
    ['totalMemory', 'reservedMemory', 'otherTasksMemory', ...(this.currentDbType === 'postgresql' ? [] : ['cpuCores'])].forEach(id => {
      domCache.addEventListener(id, 'input', () => {
        this.debouncedCalculate();
      });
    });

    // System configuration changes
    ['osType', 'storageType', 'dbSoftware', ...(this.currentDbType === 'postgresql' ? [] : ['myisamTables', 'queryCache'])].forEach(id => {
      domCache.addEventListener(id, 'change', () => {
        this.debouncedCalculate();
      });
    });

    // Button actions
    domCache.addEventListener('generateConfigBtn', 'click', () => {
      this.handleGenerateConfig();
    });

    domCache.addEventListener('copyConfigBtn', 'click', () => {
      this.handleCopyConfig();
    });

    domCache.addEventListener('downloadConfigBtn', 'click', () => {
      this.handleDownloadConfig();
    });

    // New UI buttons
    this.setupNewUIButtons();

    // Export dropdown functionality
    this.setupExportDropdown();

    // Keyboard shortcuts
    document.addEventListener('keydown', (e) => {
      this.handleKeyboardShortcuts(e);
    });

    // Click outside handler for dropdowns
    document.addEventListener('click', (e) => {
      this.handleClickOutside(e);
    });
  }

  /**
   * Setup new UI buttons added in the refactoring
   * Uses domCache for consistent DOM access
   */
  setupNewUIButtons() {
    // Help button
    domCache.addEventListener('helpButton', 'click', () => {
      this.showHelpModal();
    });

    // Share button
    domCache.addEventListener('shareButton', 'click', () => {
      this.handleShareConfig();
    });

    // Reset button
    domCache.addEventListener('resetButton', 'click', () => {
      this.handleResetForm();
    });

    // Config copy button in the output area
    domCache.addEventListener('configCopyBtn', 'click', () => {
      this.handleCopyConfig();
    });
  }

  /**
   * Setup export dropdown functionality
   * Uses domCache for consistent DOM access
   */
  setupExportDropdown() {
    const exportBtn = domCache.get('exportOptionsBtn');
    const exportMenu = domCache.get('exportMenu');

    if (exportBtn && exportMenu) {
      exportBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = domCache.hasClass('exportMenu', 'hidden');

        if (isOpen) {
          domCache.show('exportMenu');
          exportBtn.setAttribute('aria-expanded', 'true');
        } else {
          domCache.hide('exportMenu');
          exportBtn.setAttribute('aria-expanded', 'false');
        }
      });

      // Handle export options
      const exportOptions = exportMenu.querySelectorAll('.export-option');
      exportOptions.forEach(option => {
        option.addEventListener('click', (e) => {
          e.stopPropagation();
          this.handleExportOption(option);
          domCache.hide('exportMenu');
          exportBtn.setAttribute('aria-expanded', 'false');
        });
      });
    }
  }

  /**
   * Handle export option selection
   */
  async handleExportOption(option) {
    const format = option.dataset.format;
    const action = option.dataset.action;

    if (!this.currentResults) {
      this.showError('Please generate a configuration first.');
      return;
    }

    try {
      if (action === 'copy') {
        await this.handleCopyConfig();
      } else if (format) {
        const result = await configGenerator.exportToFile(this.currentResults, format, null, {
          databaseType: this.currentDbType
        });
        this.showSuccessMessage('exportOptionsBtn', 'Downloaded!', 2000);
        this.announceToScreenReader(`${format} configuration downloaded successfully`);
      }
    } catch (error) {
      this.showError(`Failed to export configuration as ${format}.`);
    }
  }

  /**
   * Handle share configuration
   */
  async handleShareConfig() {
    if (!this.currentResults) {
      this.showError('No configuration to share. Please generate a configuration first.');
      return;
    }

    try {
      const shareableURL = configGenerator.generateShareableURL(this.currentResults);
      
      // Try to use Web Share API if available
      const dbLabel = this.currentDbType === 'postgresql' ? 'PostgreSQL' : 'MySQL/MariaDB';
      if (navigator.share) {
        await navigator.share({
          title: `${dbLabel} Configuration`,
          text: `Check out this optimized ${dbLabel} configuration`,
          url: shareableURL
        });
      } else {
        // Fallback to clipboard
        await navigator.clipboard.writeText(shareableURL);
        this.showSuccessMessage('shareButton', 'Link Copied!', 2000);
        this.announceToScreenReader('Shareable configuration link copied to clipboard');
      }
    } catch (error) {
      this.showError('Failed to share configuration.');
    }
  }

  /**
   * Handle form reset
   */
  handleResetForm() {
    if (confirm('Are you sure you want to reset all settings to default values?')) {
      this.resetForm();
      this.announceToScreenReader('Form has been reset to default values');
    }
  }

  /**
   * Show help modal with proper event listener cleanup
   */
  showHelpModal() {
    const existingModal = document.querySelector('.help-modal');
    if (existingModal) {
      existingModal.remove();
    }

    // Store reference to escape handler for cleanup
    let escapeHandler = null;

    // Cleanup function to properly remove all event listeners
    const closeModal = () => {
      const modal = document.querySelector('.help-modal');
      if (modal) {
        modal.remove();
      }
      if (escapeHandler) {
        document.removeEventListener('keydown', escapeHandler);
        escapeHandler = null;
      }
      document.getElementById('helpButton')?.focus();
    };

    escapeHandler = (e) => {
      if (e.key === 'Escape') {
        closeModal();
      }
    };

    // Build modal using DOM methods for better security
    const modal = document.createElement('div');
    modal.className = 'help-modal fixed inset-0 bg-black bg-opacity-50 z-50 flex items-center justify-center p-4';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-labelledby', 'help-title');
    modal.setAttribute('aria-modal', 'true');

    // Close on backdrop click
    modal.addEventListener('click', (e) => {
      if (e.target === modal) {
        closeModal();
      }
    });

    // Static help content (safe - no user input)
    const helpHTML = this.getHelpModalContent();
    const contentWrapper = document.createElement('div');
    contentWrapper.className = 'bg-white rounded-lg shadow-xl max-w-2xl w-full max-h-[80vh] overflow-y-auto';
    contentWrapper.innerHTML = helpHTML;

    // Setup close button with proper event listener
    const closeButton = contentWrapper.querySelector('.help-modal-close');
    if (closeButton) {
      closeButton.addEventListener('click', closeModal);
    }

    modal.appendChild(contentWrapper);
    document.body.appendChild(modal);

    // Focus management
    if (closeButton) {
      closeButton.focus();
    }

    // Setup escape key handler
    document.addEventListener('keydown', escapeHandler);

    this.announceToScreenReader('Help modal opened');
  }

  /**
   * Get static help modal content (no user input - safe for innerHTML)
   */
  getHelpModalContent() {
    const isPostgres = this.currentDbType === 'postgresql';
    const title = isPostgres ? 'PostgreSQL Calculator Help' : 'MySQL/MariaDB Calculator Help';
    const primaryConfig = isPostgres ? 'postgresql.conf' : 'my.cnf';
    const databaseLabel = isPostgres ? 'PostgreSQL' : 'MySQL/MariaDB';

    return `
      <div class="p-6">
        <h2 id="help-title" class="text-2xl font-bold mb-4 text-blue-600">${title}</h2>

        <div class="space-y-4">
          <section>
            <h3 class="text-lg font-semibold mb-2">Keyboard Shortcuts</h3>
            <div class="grid grid-cols-1 md:grid-cols-2 gap-2 text-sm">
              <div><kbd class="bg-zinc-100 px-2 py-1 rounded">Ctrl/Cmd + G</kbd> Generate ${primaryConfig}</div>
              <div><kbd class="bg-zinc-100 px-2 py-1 rounded">Ctrl/Cmd + C</kbd> Copy config (when visible)</div>
              <div><kbd class="bg-zinc-100 px-2 py-1 rounded">F1</kbd> or <kbd class="bg-zinc-100 px-2 py-1 rounded">Shift + ?</kbd> Show help</div>
              <div><kbd class="bg-zinc-100 px-2 py-1 rounded">Shift + Arrow</kbd> Fine-tune sliders (0.1 increments)</div>
              <div><kbd class="bg-zinc-100 px-2 py-1 rounded">Ctrl + Arrow</kbd> Coarse-tune sliders (10 increments)</div>
              <div><kbd class="bg-zinc-100 px-2 py-1 rounded">Home/End</kbd> Min/Max slider values</div>
            </div>
          </section>

          <section>
            <h3 class="text-lg font-semibold mb-2">Usage Tips</h3>
            <ul class="list-disc list-inside space-y-1 text-sm">
              <li>Use workload templates for common configurations</li>
              <li>Monitor the performance score for optimization guidance</li>
              <li>Always test configurations in development first</li>
              <li>Consider your actual workload patterns when choosing settings</li>
              <li>Leave adequate memory for the operating system</li>
              <li>Use the share feature to save and share configurations</li>
            </ul>
          </section>

          <section>
            <h3 class="text-lg font-semibold mb-2">Workload Templates</h3>
            <div class="grid grid-cols-1 gap-2 text-sm">
              <div><strong>OLTP:</strong> High concurrency, fast transactions, strong consistency</div>
              <div><strong>OLAP:</strong> Complex queries, data analysis, large result sets</div>
              <div><strong>Mixed:</strong> Balanced for most applications with varied workloads</div>
              <div><strong>${isPostgres ? 'Web Application' : 'Web Server'}:</strong> Optimized for web applications with database backend</div>
              <div><strong>Small VPS:</strong> Conservative settings for limited resources</div>
            </div>
          </section>

          <section>
            <h3 class="text-lg font-semibold mb-2">Export Options</h3>
            <ul class="list-disc list-inside space-y-1 text-sm">
              <li><strong>${primaryConfig}:</strong> Standard ${databaseLabel} configuration file</li>
              <li><strong>JSON:</strong> Structured data format for automation</li>
              <li><strong>Docker Compose:</strong> Environment variables for containers</li>
              ${isPostgres ? '<li><strong>pg_hba.conf:</strong> PostgreSQL client authentication file</li>' : ''}
              <li><strong>Copy to Clipboard:</strong> Quick sharing and pasting</li>
            </ul>
          </section>
        </div>

        <div class="mt-6 flex justify-end">
          <button class="help-modal-close bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 rounded focus:outline-none focus:ring-2 focus:ring-blue-300">
            Close
          </button>
        </div>
      </div>
    `;
  }

  /**
   * Handle clicks outside dropdowns
   * Uses domCache for consistent DOM access
   */
  handleClickOutside(e) {
    const exportMenu = domCache.get('exportMenu');
    const exportBtn = domCache.get('exportOptionsBtn');

    if (exportMenu && !exportMenu.contains(e.target) && !exportBtn?.contains(e.target)) {
      domCache.hide('exportMenu');
      exportBtn?.setAttribute('aria-expanded', 'false');
    }
  }

  /**
   * Get adaptive step size based on current value
   */
  getAdaptiveStep(value, sliderType) {
    if (sliderType === 'totalMemory') {
      if (value < 32) return 0.5;
      if (value < 128) return 1;
      return 2;
    } else if (sliderType === 'otherTasksMemory') {
      if (value < 32) return 0.5;
      return 1;
    } else if (sliderType === 'reservedMemory') {
      return 0.1; // Keep fine control for reserved memory
    }
    return 1;
  }

  /**
   * Update slider step attribute dynamically
   */
  updateSliderStep(slider, sliderType) {
    const currentValue = parseFloat(slider.value);
    const newStep = this.getAdaptiveStep(currentValue, sliderType);
    slider.step = newStep;
  }

  /**
   * Setup slider and input synchronization
   */
  setupSliderSync() {
    const syncPairs = [
      ['totalMemorySlider', 'totalMemory', 512, 'totalMemory'],
      ['reservedMemorySlider', 'reservedMemory', 256, 'reservedMemory'],
      ['otherTasksMemorySlider', 'otherTasksMemory', 256, 'otherTasksMemory']
    ];

    syncPairs.forEach(([sliderId, inputId, max, sliderType]) => {
      this.syncSliderAndInput(sliderId, inputId, max, sliderType);
    });
  }

  /**
   * Synchronize slider and text input values with adaptive steps
   */
  syncSliderAndInput(sliderId, inputId, max, sliderType) {
    const slider = domCache.get(sliderId);
    const input = domCache.get(inputId);

    if (!slider || !input) return;

    // Set initial step
    this.updateSliderStep(slider, sliderType);

    slider.addEventListener('input', () => {
      // Update step based on current value
      this.updateSliderStep(slider, sliderType);
      
      input.value = slider.value;
      this.debouncedCalculate();
    });

    input.addEventListener('input', () => {
      const min = parseFloat(input.min) || 0;
      let value = parseFloat(input.value);
      if (isNaN(value)) value = min;
      if (value > max) value = max;
      if (value < min) value = min;
      
      input.value = value;
      slider.value = value;
      
      // Update step based on new value
      this.updateSliderStep(slider, sliderType);
      
      this.debouncedCalculate();
    });

    // Initialize slider max value
    slider.max = max;
  }

  /**
   * Handle template selection changes
   */
  handleTemplateChange(templateName) {
    let template;
    if (this.currentDbType === 'postgresql') {
      // Look up from PG templates directly
      template = templateName === 'custom' ? null : PG_WORKLOAD_TEMPLATES[templateName] || null;
      // Still set on templateManager for consistency
      templateManager.setTemplate('custom');
    } else {
      template = templateManager.setTemplate(templateName);
    }

    if (template && template.characteristics) {
      this.showTemplateInfo(template);
    }

    this.debouncedCalculate();
  }

  /**
   * Show template information to user
   */
  showTemplateInfo(template) {
    // Create or update template info display
    let infoElement = document.getElementById('templateInfo');
    
    if (!infoElement) {
      infoElement = document.createElement('div');
      infoElement.id = 'templateInfo';
      infoElement.className = 'mt-2 p-3 bg-blue-50 rounded-md text-sm';
      
      const templateSelect = domCache.get('workloadTemplate');
      if (templateSelect && templateSelect.parentNode) {
        templateSelect.parentNode.appendChild(infoElement);
      }
    }

    const nameDiv = document.createElement('div');
    nameDiv.className = 'font-medium text-blue-800';
    nameDiv.textContent = template.name;

    const descDiv = document.createElement('div');
    descDiv.className = 'text-blue-700 mb-2';
    descDiv.textContent = template.description;

    const children = [nameDiv, descDiv];

    if (template.characteristics && template.characteristics.length > 0) {
      const charDiv = document.createElement('div');
      charDiv.className = 'text-blue-600 text-xs whitespace-pre-line';
      charDiv.textContent = template.characteristics.map(char => `• ${char}`).join('\n');
      children.push(charDiv);
    }

    infoElement.replaceChildren(...children);

    // Auto-hide after a few seconds
    setTimeout(() => {
      infoElement.style.opacity = '0.7';
    }, 5000);
  }

  /**
   * Perform MySQL calculations and update UI
   * Uses batch DOM updates for better performance
   */
  async performCalculation() {
    try {
      const inputs = this.collectInputs();

      // Validate inputs are numbers before setting loading state
      if (isNaN(inputs.totalMemory) || isNaN(inputs.reservedMemory) || isNaN(inputs.otherTasksMemory)) {
        console.warn('Invalid memory values detected:', inputs);
        this.showError('Invalid memory values. Please enter valid numbers.');
        this.resetPerformanceScore();
        return;
      }

      this.setLoadingState('calculation', true);

      // Select calculator and template settings based on database type
      let templateSettings;
      let results;

      if (this.currentDbType === 'postgresql') {
        const pgTemplateName = domCache.getValue('workloadTemplate');
        templateSettings = pgTemplateName && pgTemplateName !== 'custom'
          ? PG_WORKLOAD_TEMPLATES[pgTemplateName] || null
          : null;
        results = postgresqlCalculator.calculate(inputs, templateSettings);
      } else {
        templateSettings = templateManager.getCurrentTemplate();
        results = mysqlCalculator.calculate(inputs, templateSettings);
      }

      if (!results || !results.calculations) {
        console.error('Calculation returned invalid results:', results);
        this.showError('Calculation failed to produce valid results.');
        this.setLoadingState('calculation', false);
        this.resetPerformanceScore();
        return;
      }

      this.currentResults = results;

      // Batch all DOM updates together to prevent layout thrashing
      domCache.batchUpdate([
        // Update UI with results
        () => this.updateCalculationResults(results),

        // Update performance score - always update, but show "Not Rated" for errors
        () => {
          if (!results.validationErrors || results.validationErrors.length === 0) {
            this.updatePerformanceScore(results);
          } else {
            this.resetPerformanceScore();
          }
        },

        // Hide config output when inputs change
        () => this.hideConfigOutput()
      ]);

    } catch (error) {
      console.error('Error in performCalculation:', error);
      console.error('Error details:', {
        message: error.message,
        stack: error.stack,
        name: error.name
      });
      this.showError('Error performing calculations. Please check your inputs.');
      this.resetPerformanceScore();
    } finally {
      this.setLoadingState('calculation', false);
    }
  }

  /**
   * Collect all input values from the form
   */
  collectInputs() {
    const dbSoftware = normalizeSoftware(domCache.getValue('dbSoftware'), this.currentDbType);
    const [dbEngine, dbVersion] = dbSoftware.split('-');
    return {
      totalMemory: parseFloat(domCache.getValue('totalMemory')) || 16,
      reservedMemory: parseFloat(domCache.getValue('reservedMemory')) || 0,
      otherTasksMemory: parseFloat(domCache.getValue('otherTasksMemory')) || 0,
      osType: domCache.getValue('osType') || 'linux',
      storageType: domCache.getValue('storageType') || 'ssd',
      ...(this.currentDbType === 'postgresql' ? {} : this.collectMySQLOptions(dbEngine)),
      template: domCache.getValue('workloadTemplate') || 'custom',
      dbType: this.currentDbType,
      dbEngine,
      dbVersion
    };
  }

  /**
   * MySQL/MariaDB-only inputs. The query cache option only applies to MariaDB, so it is
   * disabled for MySQL.
   */
  collectMySQLOptions(dbEngine) {
    const queryCache = domCache.get('queryCache');
    if (queryCache) {
      queryCache.disabled = dbEngine !== 'mariadb';
    }
    return {
      cpuCores: parseInt(domCache.getValue('cpuCores'), 10) || CONSTANTS.DEFAULT_CPU_CORES,
      myisamTables: Boolean(domCache.get('myisamTables')?.checked),
      queryCache: dbEngine === 'mariadb' && Boolean(queryCache?.checked)
    };
  }

  /**
   * Update the calculation results display
   */
  updateCalculationResults(results) {
    const { inputs, calculations, validationErrors } = results;
    const { totalMemory, reservedMemory, otherTasksMemory, availableMemory } = inputs;

    // Show validation errors if any
    if (validationErrors && validationErrors.length > 0) {
      console.warn('Validation errors found:', validationErrors);
      this.showError(validationErrors[0]);
      this.resetPerformanceScore();
      // Still show partial results if we have calculations
      if (calculations) {
        const resultsContainer = domCache.get('results');
        if (resultsContainer) {
          resultsContainer.replaceChildren(this.buildResultsFragment(inputs, calculations));
        }
      }
      return;
    } else {
      this.hideError();
    }

    // Build results DOM
    const resultsContainer = domCache.get('results');
    if (resultsContainer) {
      resultsContainer.replaceChildren(this.buildResultsFragment(inputs, calculations));
    }
  }

  /**
   * Build the results DOM fragment
   */
  buildResultsFragment(inputs, calculations) {
    const { totalMemory, reservedMemory, otherTasksMemory, availableMemory } = inputs;
    const dbLabel = this.currentDbType === 'postgresql' ? 'PostgreSQL' : 'MySQL/MariaDB';

    const frag = document.createDocumentFragment();

    const memHeader = document.createElement('h2');
    memHeader.className = 'text-xl font-semibold mb-3 text-blue-600';
    memHeader.textContent = 'Memory Allocation';
    frag.appendChild(memHeader);

    const memGrid = document.createElement('div');
    memGrid.className = 'grid grid-cols-2 gap-2 mb-4';

    for (const [label, value] of [
      ['Total Server Memory:', `${totalMemory} GB`],
      ['Reserved for OS:', `${reservedMemory} GB`],
      ['Other Tasks:', `${otherTasksMemory} GB`],
    ]) {
      const lDiv = document.createElement('div');
      lDiv.textContent = label;
      const vDiv = document.createElement('div');
      vDiv.textContent = value;
      memGrid.appendChild(lDiv);
      memGrid.appendChild(vDiv);
    }

    const availLabel = document.createElement('div');
    availLabel.className = 'font-semibold';
    availLabel.textContent = `Available for ${dbLabel}:`;
    const availValue = document.createElement('div');
    availValue.className = 'font-semibold';
    availValue.textContent = `${availableMemory.toFixed(1)} GB`;
    memGrid.appendChild(availLabel);
    memGrid.appendChild(availValue);
    frag.appendChild(memGrid);

    const settingsHeader = document.createElement('h2');
    settingsHeader.className = 'text-xl font-semibold mb-3 text-blue-600';
    settingsHeader.textContent = 'Recommended Settings';
    frag.appendChild(settingsHeader);

    const settingsGrid = document.createElement('div');
    settingsGrid.className = 'grid grid-cols-2 gap-2';
    if (this.currentDbType === 'postgresql') {
      this.appendPostgreSQLSettingsRows(settingsGrid, calculations, inputs);
    } else {
      this.appendMySQLSettingsRows(settingsGrid, calculations, inputs);
    }
    frag.appendChild(settingsGrid);

    const note = document.createElement('p');
    note.className = 'mt-4 text-sm text-zinc-600';
    const strong = document.createElement('strong');
    strong.textContent = 'Note:';
    note.appendChild(strong);
    note.append(' These are general recommendations based on your inputs. Always test configurations in a development environment and monitor performance in production.');
    frag.appendChild(note);

    return frag;
  }

  /**
   * Append MySQL/MariaDB setting rows into a grid container
   */
  appendMySQLSettingsRows(container, calculations, inputs = {}) {
    const settings = [
      ['innodb_buffer_pool_size', 'innodb-parameters.html#sysvar_innodb_buffer_pool_size'],
      ['innodb_buffer_pool_instances', 'innodb-parameters.html#sysvar_innodb_buffer_pool_instances'],
      ['max_connections', 'server-system-variables.html#sysvar_max_connections'],
      ['key_buffer_size', 'server-system-variables.html#sysvar_key_buffer_size'],
      ['innodb_log_file_size', 'innodb-parameters.html#sysvar_innodb_log_file_size'],
      ['query_cache_size', 'server-system-variables.html#sysvar_query_cache_size'],
      ['tmp_table_size', 'server-system-variables.html#sysvar_tmp_table_size'],
      ['innodb_log_buffer_size', 'innodb-parameters.html#sysvar_innodb_log_buffer_size'],
      ['innodb_flush_log_at_trx_commit', 'innodb-parameters.html#sysvar_innodb_flush_log_at_trx_commit'],
      ['innodb_flush_method', 'innodb-parameters.html#sysvar_innodb_flush_method'],
      ['innodb_file_per_table', 'innodb-parameters.html#sysvar_innodb_file_per_table'],
      ['innodb_io_capacity', 'innodb-parameters.html#sysvar_innodb_io_capacity'],
      ['innodb_read_io_threads', 'innodb-parameters.html#sysvar_innodb_read_io_threads'],
      ['innodb_write_io_threads', 'innodb-parameters.html#sysvar_innodb_write_io_threads'],
      ['innodb_thread_concurrency', 'innodb-parameters.html#sysvar_innodb_thread_concurrency'],
      ['sort_buffer_size', 'server-system-variables.html#sysvar_sort_buffer_size'],
      ['read_buffer_size', 'server-system-variables.html#sysvar_read_buffer_size'],
      ['read_rnd_buffer_size', 'server-system-variables.html#sysvar_read_rnd_buffer_size'],
      ['join_buffer_size', 'server-system-variables.html#sysvar_join_buffer_size'],
      ['innodb_flush_neighbors', 'innodb-parameters.html#sysvar_innodb_flush_neighbors']
    ];

    const byteSettings = new Set([
      'innodb_buffer_pool_size', 'key_buffer_size', 'innodb_log_file_size',
      'query_cache_size', 'tmp_table_size', 'innodb_log_buffer_size',
      'sort_buffer_size', 'read_buffer_size', 'read_rnd_buffer_size',
      'join_buffer_size'
    ]);

    for (const [setting, docPath] of settings) {
      const configName = getMySQLSettingName(setting, inputs);
      if (!configName) continue;
      const value = calculations[setting];
      const formattedValue = typeof value === 'number' && byteSettings.has(setting)
        ? formatBytes(value)
        : value;

      const { dbEngine, dbVersion } = inputs;
      const mysqlVersion = dbEngine === 'mysql' ? (dbVersion || '8.4') : '8.4';
      const docUrl = dbEngine === 'mariadb'
        ? (configName.startsWith('innodb_')
          ? `https://mariadb.com/docs/server/server-usage/storage-engines/innodb/innodb-system-variables#${configName}`
          : `https://mariadb.com/docs/server/server-management/variables-and-modes/server-system-variables#${configName}`)
        : `https://dev.mysql.com/doc/refman/${mysqlVersion}/en/${docPath.replaceAll(setting, configName)}`;

      const labelDiv = document.createElement('div');
      const link = document.createElement('a');
      link.href = docUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      link.className = 'text-blue-500 hover:underline';
      link.textContent = configName;
      labelDiv.appendChild(link);
      labelDiv.append(' =');

      const valueDiv = document.createElement('div');
      valueDiv.textContent = String(formattedValue ?? '');

      container.appendChild(labelDiv);
      container.appendChild(valueDiv);
    }
  }

  /**
   * Append PostgreSQL setting rows into a grid container
   */
  appendPostgreSQLSettingsRows(container, calculations, inputs) {
    const settings = [
      ['shared_buffers', 'runtime-config-resource.html#GUC-SHARED-BUFFERS'],
      ['effective_cache_size', 'runtime-config-query.html#GUC-EFFECTIVE-CACHE-SIZE'],
      ['work_mem', 'runtime-config-resource.html#GUC-WORK-MEM'],
      ['maintenance_work_mem', 'runtime-config-resource.html#GUC-MAINTENANCE-WORK-MEM'],
      ['wal_buffers', 'runtime-config-wal.html#GUC-WAL-BUFFERS'],
      ['max_wal_size', 'runtime-config-wal.html#GUC-MAX-WAL-SIZE'],
      ['min_wal_size', 'runtime-config-wal.html#GUC-MIN-WAL-SIZE'],
      ['checkpoint_completion_target', 'runtime-config-wal.html#GUC-CHECKPOINT-COMPLETION-TARGET'],
      ['random_page_cost', 'runtime-config-query.html#GUC-RANDOM-PAGE-COST'],
      ['effective_io_concurrency', 'runtime-config-resource.html#GUC-EFFECTIVE-IO-CONCURRENCY'],
      ['max_connections', 'runtime-config-connection.html#GUC-MAX-CONNECTIONS'],
      ['max_worker_processes', 'runtime-config-resource.html#GUC-MAX-WORKER-PROCESSES'],
      ['max_parallel_workers_per_gather', 'runtime-config-resource.html#GUC-MAX-PARALLEL-WORKERS-PER-GATHER'],
      ['max_parallel_workers', 'runtime-config-resource.html#GUC-MAX-PARALLEL-WORKERS'],
      ['max_parallel_maintenance_workers', 'runtime-config-resource.html#GUC-MAX-PARALLEL-MAINTENANCE-WORKERS'],
      ['default_statistics_target', 'runtime-config-query.html#GUC-DEFAULT-STATISTICS-TARGET'],
      ['huge_pages', 'runtime-config-resource.html#GUC-HUGE-PAGES']
    ];

    const byteSettings = new Set([
      'shared_buffers', 'effective_cache_size', 'work_mem',
      'maintenance_work_mem', 'wal_buffers'
    ]);

    for (const [setting, docPath] of settings) {
      const value = calculations[setting];
      if (value === undefined) continue;

      const formattedValue = typeof value === 'number' && byteSettings.has(setting)
        ? formatBytes(value)
        : value;

      const docUrl = `https://www.postgresql.org/docs/${getPostgresqlVersion(inputs)}/${docPath}`;

      const labelDiv = document.createElement('div');
      const link = document.createElement('a');
      link.href = docUrl;
      link.target = '_blank';
      link.rel = 'noopener';
      link.className = 'text-blue-500 hover:underline';
      link.textContent = setting;
      labelDiv.appendChild(link);
      labelDiv.append(' =');

      const valueDiv = document.createElement('div');
      valueDiv.textContent = String(formattedValue ?? '');

      container.appendChild(labelDiv);
      container.appendChild(valueDiv);
    }
  }

  /**
   * Update performance score display
   */
  updatePerformanceScore(results) {
    try {
      const calculator = this.currentDbType === 'postgresql' ? postgresqlCalculator : mysqlCalculator;
      const scoreData = calculator.calculatePerformanceScore(results);

      // Validate score data
      if (!scoreData) {
        console.error('Performance score calculation returned null/undefined');
        this.resetPerformanceScore();
        return;
      }

      if (typeof scoreData.totalScore === 'undefined') {
        console.error('Performance score missing totalScore property', scoreData);
        this.resetPerformanceScore();
        return;
      }

      if (isNaN(scoreData.totalScore)) {
        console.error('Performance score is NaN - check calculation inputs', {
          inputs: results.inputs,
          calculations: results.calculations
        });
        this.resetPerformanceScore();
        return;
      }

      const { totalScore, scores, recommendations } = scoreData;

      // Update circular progress with improved styling
      this.updateScoreCircleDisplay(totalScore);

      // Update score value
      domCache.setText('scoreValue', totalScore.toString());

      // Update score breakdown
      this.updateScoreBreakdown(scores);

      // Update recommendations
      this.updateRecommendations(recommendations);
    } catch (error) {
      console.error('Error updating performance score:', error);
      console.error('Error details:', {
        message: error.message,
        stack: error.stack,
        inputs: results?.inputs
      });
      this.resetPerformanceScore();
    }
  }

  /**
   * Reset performance score to default state
   * Uses domCache for consistent DOM access
   */
  resetPerformanceScore() {
    try {
      // Reset score value to 0
      domCache.setText('scoreValue', '0');

      // Reset score circle using domCache
      const circle = domCache.get('scoreCircle');
      if (circle) {
        const circumference = 2 * Math.PI * 42;
        circle.style.strokeDasharray = `${circumference} ${circumference}`;
        circle.style.strokeDashoffset = circumference;
        circle.style.stroke = '#ef4444'; // Red for error state
      }

      // Reset score grade using domCache
      const scoreGrade = domCache.get('scoreGrade');
      if (scoreGrade) {
        scoreGrade.textContent = 'N/A';
        scoreGrade.className = 'text-xs font-medium px-2 py-1 rounded-full bg-zinc-100 text-zinc-600';
      }

      // Clear score breakdown
      const scoreBreakdown = domCache.get('scoreBreakdown');
      if (scoreBreakdown) {
        const message = document.createElement('p');
        message.className = 'text-zinc-500 col-span-2';
        message.textContent = 'Enter valid configuration to see score breakdown.';
        scoreBreakdown.replaceChildren(message);
      }

      // Clear recommendations
      const recommendationsContainer = domCache.get('scoreRecommendations');
      if (recommendationsContainer) {
        const ul = recommendationsContainer.querySelector('ul');
        if (ul) {
          ul.textContent = '';
          const li = document.createElement('li');
          li.className = 'text-zinc-500';
          li.textContent = 'Fix configuration errors to see recommendations.';
          ul.appendChild(li);
        }
      }
    } catch (error) {
      console.error('Error resetting performance score:', error);
    }
  }

  /**
   * Update the circular score indicator with improved styling
   * Uses domCache for consistent DOM access
   */
  updateScoreCircleDisplay(score) {
    const circle = domCache.get('scoreCircle');
    const scoreGrade = domCache.get('scoreGrade');

    if (!circle) return;

    const circumference = 2 * Math.PI * 42; // radius = 42
    const offset = circumference - (score / 100) * circumference;

    // Update circle progress
    circle.style.strokeDasharray = `${circumference} ${circumference}`;
    circle.style.strokeDashoffset = offset;
    
    // Update color and grade based on score
    let color = '#ef4444'; // Red for low scores
    let gradeText = 'Poor';
    let gradeClass = 'bg-red-100 text-red-800';
    
    if (score >= 90) {
      color = '#10b981'; // Green
      gradeText = 'Excellent';
      gradeClass = 'bg-green-100 text-green-800';
    } else if (score >= 80) {
      color = '#10b981'; // Green
      gradeText = 'Good';
      gradeClass = 'bg-green-100 text-green-800';
    } else if (score >= 70) {
      color = '#3b82f6'; // Blue
      gradeText = 'Fair';
      gradeClass = 'bg-blue-100 text-blue-800';
    } else if (score >= 50) {
      color = '#f59e0b'; // Orange
      gradeText = 'Needs Work';
      gradeClass = 'bg-orange-100 text-orange-800';
    }
    
    circle.style.stroke = color;
    
    // Update grade display if element exists
    if (scoreGrade) {
      scoreGrade.textContent = gradeText;
      scoreGrade.className = `text-xs font-medium px-2 py-1 rounded-full ${gradeClass}`;
    }
  }

  /**
   * Update score breakdown bars
   */
  updateScoreBreakdown(scores) {
    const cards = Object.entries(scores).map(([category, score]) => {
      const displayName = category.replace(/([A-Z])/g, ' $1')
        .replace(/^./, str => str.toUpperCase());

      const card = document.createElement('div');
      card.className = 'bg-zinc-50 p-3 rounded-md';

      const nameDiv = document.createElement('div');
      nameDiv.className = 'text-sm font-medium';
      nameDiv.textContent = displayName;

      const row = document.createElement('div');
      row.className = 'flex items-center mt-1';

      const track = document.createElement('div');
      track.className = 'bg-zinc-200 h-2 rounded-full flex-grow';

      const fill = document.createElement('div');
      fill.className = 'bg-blue-500 h-2 rounded-full transition-all duration-300';
      fill.style.width = `${Math.max(0, score * 5)}%`;

      const label = document.createElement('span');
      label.className = 'ml-2 text-sm font-medium';
      label.textContent = `${Math.round(score)}/20`;

      track.appendChild(fill);
      row.appendChild(track);
      row.appendChild(label);
      card.appendChild(nameDiv);
      card.appendChild(row);
      return card;
    });

    const container = domCache.get('scoreBreakdown');
    if (container) {
      container.replaceChildren(...cards);
    }
  }

  /**
   * Update recommendations list
   */
  updateRecommendations(recommendations) {
    try {
      // Ensure recommendations is always an array
      if (!Array.isArray(recommendations)) {
        console.error('Recommendations is not an array, using fallback:', recommendations);
        recommendations = ['Unable to generate recommendations. Please check your configuration.'];
      }

      // Provide a default message if empty
      if (recommendations.length === 0) {
        recommendations = [this.currentDbType === 'postgresql'
          ? 'Your PostgreSQL configuration is well optimized for your hardware. Monitor pg_stat_activity, pg_stat_bgwriter, and query plans to fine-tune further.'
          : 'Your MySQL/MariaDB configuration is well optimized for your hardware. Monitor cache hit ratios and query performance to fine-tune further based on your specific workload patterns.'];
      }

      const recommendationsContainer = domCache.get('scoreRecommendations');
      if (!recommendationsContainer) {
        console.error('Recommendations container element not found in DOM');
        return;
      }

      const ul = recommendationsContainer.querySelector('ul');
      if (!ul) {
        console.error('Recommendations list element not found in DOM');
        return;
      }

      ul.replaceChildren(...recommendations.map(rec => {
        const li = document.createElement('li');
        li.className = 'mb-2';
        li.textContent = rec;
        return li;
      }));
    } catch (error) {
      console.error('Error updating recommendations:', error);
    }
  }

  /**
   * Announce message to screen readers
   */
  announceToScreenReader(message) {
    const announcer = document.getElementById('screenReaderAnnouncements');
    if (announcer) {
      announcer.textContent = message;
      
      // Clear after a short delay to allow for re-announcements
      setTimeout(() => {
        announcer.textContent = '';
      }, 1000);
    }
  }

  /**
   * Handle config generation
   */
  async handleGenerateConfig() {
    if (!this.currentResults) {
      this.showError('Please wait for calculations to complete first.');
      return;
    }

    try {
      this.setLoadingState('config-generation', true);

      const configFormat = this.currentDbType === 'postgresql' ? 'postgresql.conf' : 'my.cnf';
      const config = configGenerator.generateConfig(this.currentResults, configFormat, {
        includeComments: true,
        includeReplication: true,
        includeLogging: true
      });

      domCache.setText('configContent', config);
      domCache.show('configOutput');
      domCache.show('copyConfigBtn');
      domCache.show('downloadConfigBtn');
      domCache.show('exportOptionsBtn');

    } catch (error) {
      this.showError('Error generating configuration file.');
    } finally {
      this.setLoadingState('config-generation', false);
    }
  }

  /**
   * Handle copying config to clipboard
   */
  async handleCopyConfig() {
    try {
      const configFormat = this.currentDbType === 'postgresql' ? 'postgresql.conf' : 'my.cnf';
      await configGenerator.copyToClipboard(this.currentResults, configFormat);
      this.showSuccessMessage('copyConfigBtn', 'Copied!', 2000);
    } catch (error) {
      this.showError('Failed to copy to clipboard. Please try selecting and copying manually.');
    }
  }

  /**
   * Handle downloading config file
   */
  async handleDownloadConfig() {
    try {
      const configFormat = this.currentDbType === 'postgresql' ? 'postgresql.conf' : 'my.cnf';
      const result = await configGenerator.exportToFile(this.currentResults, configFormat);
      this.showSuccessMessage('downloadConfigBtn', 'Downloaded!', 2000);
    } catch (error) {
      this.showError('Failed to download configuration file.');
    }
  }

  /**
   * Handle keyboard shortcuts
   */
  handleKeyboardShortcuts(e) {
    // Ctrl/Cmd + G - Generate config
    if ((e.ctrlKey || e.metaKey) && e.key === 'g') {
      e.preventDefault();
      this.handleGenerateConfig();
    }
    
    // Ctrl/Cmd + C (when config is visible) - Copy config
    if ((e.ctrlKey || e.metaKey) && e.key === 'c' && domCache.isVisible('configOutput')) {
      if (!domCache.get('configContent').contains(document.activeElement)) {
        e.preventDefault();
        this.handleCopyConfig();
      }
    }
  }

  /**
   * Load configuration from URL parameters
   */
  loadConfigFromURL() {
    const config = configGenerator.loadFromURL();
    if (!config) return;

    config.dbSoftware = normalizeSoftware(config.dbSoftware, this.currentDbType);

    // Populate inputs
    Object.entries(config).forEach(([key, value]) => {
      if (key === 'dbType' || key === 'template') return;
      const element = domCache.get(key);
      if (element) {
        if (element.type === 'checkbox') {
          element.checked = Boolean(value);
          return;
        }
        element.value = value;

        // Also update corresponding slider
        if (['totalMemory', 'reservedMemory', 'otherTasksMemory'].includes(key)) {
          const slider = domCache.get(key + 'Slider');
          if (slider) {
            slider.value = value;
          }
        }
      }
    });

    // Set template
    if (config.template) {
      const select = domCache.get('workloadTemplate');
      const hasTemplateOption = select && Array.from(select.options).some(option => option.value === config.template);

      if (hasTemplateOption) {
        select.value = config.template;
      }

      if (this.currentDbType !== 'postgresql' && hasTemplateOption) {
        templateManager.setTemplate(config.template);
      }
    }
  }

  /**
   * Show error message
   */
  showError(message) {
    domCache.setText('error', message);
    domCache.show('error');
    
    // Auto-hide after 10 seconds
    setTimeout(() => {
      this.hideError();
    }, 10000);
  }

  /**
   * Hide error message
   */
  hideError() {
    domCache.hide('error');
  }

  /**
   * Show success message on button
   */
  showSuccessMessage(buttonId, message, duration = 2000) {
    const button = domCache.get(buttonId);
    if (!button) return;

    const originalText = button.textContent;
    button.textContent = message;
    button.style.backgroundColor = '#10b981'; // Green

    setTimeout(() => {
      button.textContent = originalText;
      button.style.backgroundColor = ''; // Reset to original
    }, duration);
  }

  /**
   * Hide configuration output
   */
  hideConfigOutput() {
    domCache.hide('configOutput');
    domCache.hide('copyConfigBtn');
    domCache.hide('downloadConfigBtn');
  }

  /**
   * Set loading state for UI elements
   */
  setLoadingState(operation, isLoading) {
    if (isLoading) {
      this.loadingStates.add(operation);
    } else {
      this.loadingStates.delete(operation);
    }

    // Update UI based on loading states
    const anyLoading = this.loadingStates.size > 0;
    
    const configLabel = this.currentDbType === 'postgresql' ? 'postgresql.conf' : 'my.cnf';

    if (operation === 'calculation') {
      const button = domCache.get('generateConfigBtn');
      if (button) {
        button.disabled = isLoading;
        button.textContent = isLoading ? 'Calculating...' : `Generate ${configLabel} File`;
      }
    }

    if (operation === 'config-generation') {
      const button = domCache.get('generateConfigBtn');
      if (button) {
        button.disabled = isLoading;
        button.textContent = isLoading ? 'Generating...' : `Generate ${configLabel} File`;
      }
    }
  }

  /**
   * Export current configuration as shareable URL
   */
  generateShareableURL() {
    if (!this.currentResults) {
      this.showError('No configuration to share. Please generate a configuration first.');
      return null;
    }

    return configGenerator.generateShareableURL(this.currentResults);
  }

  /**
   * Reset form to default values
   */
  resetForm() {
    domCache.setValue('dbSoftware', this.currentDbType === 'postgresql' ? POSTGRESQL_DEFAULT_SOFTWARE : MYSQL_DEFAULT_SOFTWARE);
    domCache.setValue('totalMemory', 16);
    domCache.setValue('totalMemorySlider', 16);
    domCache.setValue('reservedMemory', 0);
    domCache.setValue('reservedMemorySlider', 0);
    domCache.setValue('otherTasksMemory', 0);
    domCache.setValue('otherTasksMemorySlider', 0);
    domCache.setValue('osType', 'linux');
    domCache.setValue('storageType', 'ssd');
    if (this.currentDbType !== 'postgresql') {
      domCache.setValue('cpuCores', CONSTANTS.DEFAULT_CPU_CORES);
      domCache.get('myisamTables').checked = false;
      domCache.get('queryCache').checked = false;
    }
    domCache.setValue('workloadTemplate', 'custom');

    if (this.currentDbType !== 'postgresql') {
      templateManager.setTemplate('custom');
    }
    this.hideError();
    this.hideConfigOutput();

    this.debouncedCalculate();
  }
}

// Export singleton instance
export const uiManager = new UIManager();
