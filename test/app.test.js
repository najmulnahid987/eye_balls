'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const Database = require('better-sqlite3');
const auth = require('../auth');
const database = require('../database');
const dateUtils = require('../date-utils');

let testDirectory;
let databasePath;

test.beforeEach(() => {
  auth.logoutUser();
  testDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'eyeballs-test-'));
  databasePath = path.join(testDirectory, 'productivity.sqlite');
  database.initializeDatabase(databasePath);
});

test.afterEach(() => {
  auth.logoutUser();
  database.closeDatabase();
  if (testDirectory) {
    fs.rmSync(testDirectory, { recursive: true, force: true });
    testDirectory = null;
  }
});

function createTestUser(username) {
  return Number(database.createUser(
    username,
    'test-hash',
    'test-salt',
    new Date().toISOString()
  ));
}

test('registration, duplicate rejection, login, and logout work', async () => {
  const registered = await auth.registerUser({
    username: 'Qa_User',
    password: 'correctHorse1'
  });
  assert.equal(registered.username, 'Qa_User');
  assert.equal(auth.getSession().id, registered.id);

  await assert.rejects(
    auth.registerUser({ username: 'qa_user', password: 'anotherPass1' }),
    (error) => error.code === 'username-taken'
  );

  auth.logoutUser();
  await assert.rejects(
    auth.loginUser({ username: 'qa_user', password: 'wrong-password' }),
    (error) => error.code === 'invalid-credentials'
  );
  const loggedIn = await auth.loginUser({
    username: ' qa_user ',
    password: 'correctHorse1'
  });
  assert.equal(loggedIn.id, registered.id);

  auth.logoutUser();
  assert.equal(auth.getSession(), null);
});

test('tasks are validated, user-scoped, and persistent', () => {
  const ownerId = createTestUser('task_owner');
  const otherUserId = createTestUser('task_other');
  const [firstDate, secondDate] = dateUtils.getWeekDates('2026-12-26');

  const firstTask = database.addTask(ownerId, firstDate, '  Prepare release  ');
  const secondTask = database.addTask(ownerId, secondDate, 'Another day');
  assert.equal(firstTask.title, 'Prepare release');
  assert.deepEqual(
    database.getTasksForDate(ownerId, firstDate).map((task) => task.id),
    [firstTask.id]
  );
  assert.deepEqual(database.getTasksForDate(otherUserId, firstDate), []);

  assert.throws(
    () => database.addTask(ownerId, firstDate, '   '),
    (error) => error.code === 'invalid-title'
  );
  assert.throws(
    () => database.addTask(ownerId, firstDate, 'x'.repeat(201)),
    (error) => error.code === 'title-too-long'
  );
  assert.throws(
    () => database.addTask(ownerId, '2025-02-29', 'Invalid date'),
    (error) => error.code === 'invalid-date'
  );

  assert.equal(database.updateTask(ownerId, firstTask.id, 'Updated title').title, 'Updated title');
  assert.equal(database.setTaskCompletion(ownerId, firstTask.id, true).is_completed, 1);
  assert.throws(
    () => database.updateTask(otherUserId, firstTask.id, 'Not allowed'),
    (error) => error.code === 'task-not-found'
  );
  assert.equal(database.deleteTask(ownerId, secondTask.id), true);

  database.closeDatabase();
  database.initializeDatabase(databasePath);
  const persistedTask = database.getTasksForDate(ownerId, firstDate)[0];
  assert.equal(persistedTask.title, 'Updated title');
  assert.equal(persistedTask.is_completed, 1);
});

test('weekly date statuses preserve all three states and user isolation', () => {
  const ownerId = createTestUser('date_owner');
  const otherUserId = createTestUser('date_other');
  const week = dateUtils.getWeekDates('2026-12-26');

  assert.deepEqual(
    database.getDateStatuses(ownerId, week).map((entry) => entry.status),
    Array(7).fill(null)
  );
  database.setDateStatus(ownerId, week[0], true);
  database.setDateStatus(ownerId, week[1], false);
  database.setDateStatus(ownerId, week[2], null);

  const statuses = database.getDateStatuses(ownerId, week).map((entry) => entry.status);
  assert.deepEqual(statuses, [1, 0, null, null, null, null, null]);
  const counts = statuses.reduce((result, status) => {
    if (status === 1) result.checked += 1;
    else if (status === 0) result.unchecked += 1;
    else result.none += 1;
    return result;
  }, { checked: 0, unchecked: 0, none: 0 });
  assert.equal(counts.checked + counts.unchecked + counts.none, 7);
  assert.deepEqual(
    database.getDateStatuses(otherUserId, week).map((entry) => entry.status),
    Array(7).fill(null)
  );

  database.closeDatabase();
  database.initializeDatabase(databasePath);
  assert.deepEqual(
    database.getDateStatuses(ownerId, week).map((entry) => entry.status),
    statuses
  );
});

test('streak start, reset, persistence, and isolation work', () => {
  const originalNow = Date.now;
  let now = 1_800_000_000_000;
  Date.now = () => now;

  try {
    const ownerId = createTestUser('streak_owner');
    const otherUserId = createTestUser('streak_other');
    const inspect = new Database(databasePath);
    try {
      assert.equal(database.resetStreak(ownerId).status, 'not_started');
      assert.equal(
        inspect.prepare('SELECT COUNT(*) AS count FROM streak WHERE user_id = ?').get(ownerId).count,
        0
      );
    } finally {
      inspect.close();
    }

    const started = database.startStreak(ownerId);
    now += 5_000;
    const duplicateStart = database.startStreak(ownerId);
    assert.equal(duplicateStart.started_at_utc_ms, started.started_at_utc_ms);
    assert.equal(database.getStreak(ownerId).current_streak_ms, 5_000);
    assert.equal(database.getStreak(otherUserId).status, 'not_started');

    database.closeDatabase();
    database.initializeDatabase(databasePath);
    assert.equal(database.getStreak(ownerId).started_at_utc_ms, started.started_at_utc_ms);

    now = started.started_at_utc_ms + 12_000;
    const reset = database.resetStreak(ownerId);
    assert.equal(reset.status, 'not_started');
    assert.equal(reset.longest_streak_ms, 12_000);
    assert.equal(database.getStreak(otherUserId).longest_streak_ms, 0);
  } finally {
    Date.now = originalNow;
  }
});

test('versioned migration preserves existing users and tasks', () => {
  database.closeDatabase();
  const legacyPath = path.join(testDirectory, 'legacy.sqlite');
  const legacy = new Database(legacyPath);
  legacy.exec(`
    CREATE TABLE users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE tasks (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL,
      task_date TEXT NOT NULL,
      title TEXT NOT NULL,
      is_completed INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
    INSERT INTO users VALUES (1, 'existing_user', 'hash', 'salt', '2026-01-01T00:00:00.000Z');
    INSERT INTO tasks VALUES (1, 1, '2026-12-26', 'Existing task', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');
  `);
  legacy.close();

  databasePath = legacyPath;
  database.initializeDatabase(legacyPath);
  const migrated = new Database(legacyPath);
  try {
    assert.equal(migrated.pragma('user_version', { simple: true }), 1);
    assert.equal(migrated.prepare('SELECT username FROM users WHERE id = 1').get().username, 'existing_user');
    assert.equal(migrated.prepare('SELECT title FROM tasks WHERE id = 1').get().title, 'Existing task');
    assert.equal(
      migrated.prepare("SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'table' AND name = 'streak'").get().count,
      1
    );
  } finally {
    migrated.close();
  }

  database.closeDatabase();
  database.initializeDatabase(legacyPath);
  assert.equal(database.getStreak(1).status, 'not_started');
});
