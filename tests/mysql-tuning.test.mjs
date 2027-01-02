import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ConfigGenerator } from '../src/scripts/config-generator.js';
import { MySQLCalculator } from '../src/scripts/calculations.js';
import { WORKLOAD_TEMPLATES } from '../src/scripts/templates.js';
import { MYSQL_DEFAULT_SOFTWARE } from '../src/scripts/database-versions.js';

const MB = 1024 * 1024;
const GB = 1024 * MB;
const generator = new ConfigGenerator();
const base = { totalMemory: 32, reservedMemory: 2, otherTasksMemory: 1, osType: 'linux', storageType: 'nvme', template: 'custom', dbType: 'mysql' };
const setting = (config, key) => config.match(new RegExp(`^${key}\\s*=\\s*(.+)$`, 'm'))?.[1];
const calculate = (inputs, template = null) => new MySQLCalculator().calculate({ ...base, ...inputs }, template);

test('memory buffers do not scale with RAM', () => {
  const { calculations } = calculate({ dbEngine: 'mariadb', dbVersion: '11.8', totalMemory: 256 });
  const config = generator.generateConfig(calculate({ dbEngine: 'mariadb', dbVersion: '11.8', totalMemory: 256 }));

  assert.equal(calculations.key_buffer_size, 16 * MB);
  assert.equal(setting(config, 'query_cache_size'), '0');
  assert.equal(setting(config, 'query_cache_type'), '0');
  assert.ok(calculations.tmp_table_size <= 256 * MB);
  assert.ok(calculations.sort_buffer_size <= 1 * MB);
  assert.ok(calculations.join_buffer_size <= 1 * MB);
});

test('adaptive hash index and change buffering follow current defaults', () => {
  for (const [dbEngine, dbVersion] of [['mysql', '8.0'], ['mysql', '8.4'], ['mysql', '9.7'], ['mariadb', '10.6']]) {
    const config = generator.generateConfig(calculate({ dbEngine, dbVersion }));
    assert.equal(setting(config, 'innodb_adaptive_hash_index'), '0', `${dbEngine} ${dbVersion}`);
    assert.equal(setting(config, 'innodb_change_buffering'), 'none', `${dbEngine} ${dbVersion}`);
  }
});

test('thread settings follow the CPU count, not RAM', () => {
  const small = calculate({ dbEngine: 'mariadb', dbVersion: '11.8', cpuCores: 2 });
  const large = calculate({ dbEngine: 'mariadb', dbVersion: '11.8', cpuCores: 32 });

  assert.equal(setting(generator.generateConfig(small), 'thread_pool_size'), '2');
  assert.equal(setting(generator.generateConfig(large), 'thread_pool_size'), '32');
  assert.equal(small.calculations.innodb_read_io_threads, 4);
  assert.equal(large.calculations.innodb_read_io_threads, 16);
  assert.equal(small.calculations.innodb_purge_threads, 1);
  assert.equal(large.calculations.innodb_purge_threads, 4);

  const mysql = calculate({ dbEngine: 'mysql', dbVersion: '8.4', cpuCores: 2 }).calculations;
  assert.ok(mysql.innodb_buffer_pool_instances <= 2);
  assert.equal(mysql.innodb_page_cleaners, mysql.innodb_buffer_pool_instances);
});

test('missing or invalid CPU counts fall back to four cores', () => {
  for (const cpuCores of [undefined, 0, -3, 'abc']) {
    assert.equal(calculate({ dbEngine: 'mysql', dbVersion: '8.4', cpuCores }).inputs.cpuCores, 4);
  }
});

test('redo log is sized from the CPU count and bounded by the buffer pool', () => {
  assert.equal(calculate({ dbEngine: 'mysql', dbVersion: '8.4', cpuCores: 8 }).calculations.innodb_log_file_size, 4 * GB);
  assert.equal(calculate({ dbEngine: 'mysql', dbVersion: '8.4', cpuCores: 128, totalMemory: 512 }).calculations.innodb_log_file_size, 16 * GB);

  const tiny = calculate({ dbEngine: 'mysql', dbVersion: '8.4', cpuCores: 64, totalMemory: 2, reservedMemory: 1, otherTasksMemory: 0 }).calculations;
  assert.ok(tiny.innodb_log_file_size <= Math.max(256 * MB, tiny.innodb_buffer_pool_size));
});

test('io capacity comes from the storage type', () => {
  const capacity = storageType => calculate({ dbEngine: 'mysql', dbVersion: '8.4', storageType }).calculations;
  assert.deepEqual([capacity('hdd').innodb_io_capacity, capacity('ssd').innodb_io_capacity, capacity('nvme').innodb_io_capacity], [200, 2000, 10000]);
  assert.equal(capacity('nvme').innodb_io_capacity_max, 20000);
});

test('workload templates are recognised and keep storage-specific flushing', () => {
  const olap = calculate({ dbEngine: 'mysql', dbVersion: '8.4' }, WORKLOAD_TEMPLATES.olap).calculations;
  const oltp = calculate({ dbEngine: 'mysql', dbVersion: '8.4' }, WORKLOAD_TEMPLATES.oltp).calculations;
  assert.ok(olap.sort_buffer_size > oltp.sort_buffer_size);
  assert.ok(olap.tmp_table_size > oltp.tmp_table_size);

  const hdd = calculate({ dbEngine: 'mysql', dbVersion: '8.4', storageType: 'hdd' }, WORKLOAD_TEMPLATES.oltp).calculations;
  assert.equal(hdd.innodb_flush_neighbors, 1);
});

test('MySQL 8.4 and later use current option names', () => {
  for (const dbVersion of ['8.4', '9.7']) {
    const config = generator.generateConfig(calculate({ dbEngine: 'mysql', dbVersion }));
    assert.ok(setting(config, 'innodb_redo_log_capacity'));
    assert.equal(setting(config, 'innodb_log_file_size'), undefined);
    assert.equal(setting(config, 'binlog_format'), undefined);
  }
  assert.equal(setting(generator.generateConfig(calculate({ dbEngine: 'mariadb', dbVersion: '11.8' })), 'binlog_format'), 'ROW');
  assert.equal(MYSQL_DEFAULT_SOFTWARE, 'mysql-8.4');
});

test('shared links keep the CPU count', () => {
  const previous = globalThis.window;
  try {
    const url = generator.generateShareableURL({ inputs: { ...base, dbEngine: 'mysql', dbVersion: '8.4', cpuCores: 12 } }, 'https://example.com/');
    globalThis.window = { location: { search: new URL(url).search } };
    assert.equal(generator.loadFromURL().cpuCores, 12);

    globalThis.window = { location: { search: '?totalMemory=16&cpuCores=9999' } };
    assert.equal(generator.loadFromURL().cpuCores, 256);
  } finally { globalThis.window = previous; }
});

test('warns when worst-case connection memory exceeds the available memory', () => {
  const calculator = new MySQLCalculator();
  const results = calculator.calculate({ ...base, dbEngine: 'mysql', dbVersion: '8.4' });
  results.calculations.max_connections = 20000;
  const { recommendations } = calculator.calculatePerformanceScore(results);
  assert.ok(recommendations.some(text => text.includes('session buffers at once')));
});

test('MyISAM tables get a key buffer taken from the buffer pool', () => {
  const innodbOnly = calculate({ dbEngine: 'mysql', dbVersion: '8.4' }).calculations;
  const myisam = calculate({ dbEngine: 'mysql', dbVersion: '8.4', myisamTables: true }).calculations;

  assert.equal(innodbOnly.key_buffer_size, 16 * MB);
  assert.ok(myisam.key_buffer_size > 2 * GB);
  assert.equal(
    innodbOnly.innodb_buffer_pool_size - myisam.innodb_buffer_pool_size,
    myisam.key_buffer_size - innodbOnly.key_buffer_size
  );

  const withTemplate = calculate({ dbEngine: 'mysql', dbVersion: '8.4', myisamTables: true }, WORKLOAD_TEMPLATES.oltp).calculations;
  assert.ok(withTemplate.innodb_buffer_pool_size < calculate({ dbEngine: 'mysql', dbVersion: '8.4' }, WORKLOAD_TEMPLATES.oltp).calculations.innodb_buffer_pool_size);
});

test('query cache is opt-in and only on MariaDB', () => {
  const mariadb = generator.generateConfig(calculate({ dbEngine: 'mariadb', dbVersion: '11.8', queryCache: true }));
  assert.equal(setting(mariadb, 'query_cache_size'), '64M');
  assert.equal(setting(mariadb, 'query_cache_type'), '1');
  assert.equal(setting(mariadb, 'query_cache_limit'), '1M');

  const small = calculate({ dbEngine: 'mariadb', dbVersion: '11.8', queryCache: true, totalMemory: 4, reservedMemory: 1, otherTasksMemory: 0 });
  assert.equal(small.calculations.query_cache_size, 32 * MB);

  const mysql = generator.generateConfig(calculate({ dbEngine: 'mysql', dbVersion: '8.4', queryCache: true }));
  assert.equal(setting(mysql, 'query_cache_size'), undefined);
  assert.equal(calculate({ dbEngine: 'mysql', dbVersion: '8.4', queryCache: true }).calculations.query_cache_size, 0);
});

test('query cache on many cores gets a warning', () => {
  const calculator = new MySQLCalculator();
  const warns = cpuCores => calculator
    .calculatePerformanceScore(calculator.calculate({ ...base, dbEngine: 'mariadb', dbVersion: '11.8', queryCache: true, cpuCores }))
    .recommendations.some(text => text.includes('query cache is on'));
  assert.equal(warns(2), false);
  assert.equal(warns(16), true);
});

test('shared links keep the MyISAM and query cache options', () => {
  const previous = globalThis.window;
  try {
    const url = generator.generateShareableURL({ inputs: { ...base, dbEngine: 'mariadb', dbVersion: '11.8', myisamTables: true, queryCache: true } }, 'https://example.com/');
    globalThis.window = { location: { search: new URL(url).search } };
    const loaded = generator.loadFromURL();
    assert.equal(loaded.myisamTables, true);
    assert.equal(loaded.queryCache, true);

    globalThis.window = { location: { search: '?totalMemory=16&dbType=postgresql&cpuCores=8' } };
    assert.equal(generator.loadFromURL().cpuCores, undefined);
  } finally { globalThis.window = previous; }
});
