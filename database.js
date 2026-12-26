'use strict';

const Database = require('better-sqlite3');
const { parseLocalDate } = require('./date-utils');

let database = null;

class StreakOperationError extends Error {
  constructor(code) {
    super(code);
    this.name = 'StreakOperationError';
    this.code = code;
  }
}

class TaskOperationError extends Error {
  constructor(code) {
    super(code);
    this.name = 'TaskOperationError';
    this.code = code;
  }
}

function initializeDatabase(databasePath) {
  if (database && database.open) {
    return;
  }

  database = new Database(databasePath);
  try {
    database.pragma('journal_mode = WAL');
    database.pragma('foreign_keys = ON');
    database.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY,
        username TEXT NOT NULL COLLATE NOCASE UNIQUE,
        password_hash TEXT NOT NULL,
        password_salt TEXT NOT NULL,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS tasks (
        id INTEGER PRIMARY KEY,
        user_id INTEGER NOT NULL,
        task_date TEXT NOT NULL,
        title TEXT NOT NULL,
        is_completed INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );

      CREATE INDEX IF NOT EXISTS idx_tasks_user_id_task_date
        ON tasks (user_id, task_date);

      CREATE TABLE IF NOT EXISTS date_statuses (
        user_id INTEGER NOT NULL,
        status_date TEXT NOT NULL,
        status INTEGER CHECK (status IS NULL OR status IN (0, 1)),
        updated_at TEXT NOT NULL,
        PRIMARY KEY (user_id, status_date),
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
      );
    `);

    runMigrations();
  } catch (error) {
    database.close();
    database = null;
    throw error;
  }
}

function runMigrations() {
  const migrations = [
    (connection) => {
      connection.exec(`
        CREATE TABLE streak (
          id INTEGER PRIMARY KEY,
          user_id INTEGER NOT NULL UNIQUE,
          status TEXT NOT NULL CHECK (status IN ('not_started', 'running')),
          started_at_utc_ms INTEGER,
          longest_streak_ms INTEGER NOT NULL DEFAULT 0 CHECK (longest_streak_ms >= 0),
          created_at TEXT NOT NULL,
          updated_at TEXT NOT NULL,
          FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
          CHECK (
            (status = 'not_started' AND started_at_utc_ms IS NULL) OR
            (status = 'running' AND started_at_utc_ms IS NOT NULL)
          )
        );
      `);
    }
  ];

  let currentVersion = database.pragma('user_version', { simple: true });
  if (currentVersion > migrations.length) {
    throw new Error(`Database schema version ${currentVersion} is newer than supported.`);
  }

  while (currentVersion < migrations.length) {
    const migration = migrations[currentVersion];
    const nextVersion = currentVersion + 1;
    database.transaction(() => {
      migration(database);
      database.pragma(`user_version = ${nextVersion}`);
    })();
    currentVersion = nextVersion;
  }
}

function isDatabaseConnected() {
  if (!database || !database.open) {
    return false;
  }

  database.prepare('SELECT 1').get();
  return true;
}

function createUser(username, passwordHash, passwordSalt, createdAt) {
  const result = database.prepare(`
    INSERT INTO users (username, password_hash, password_salt, created_at)
    VALUES (?, ?, ?, ?)
  `).run(username, passwordHash, passwordSalt, createdAt);

  return result.lastInsertRowid;
}

function validateTaskUserId(userId) {
  if (!Number.isSafeInteger(userId) || userId < 1) {
    throw new TaskOperationError('unauthenticated');
  }

  return userId;
}

function validateTaskDate(taskDate) {
  if (typeof taskDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(taskDate)) {
    throw new TaskOperationError('invalid-date');
  }

  try {
    parseLocalDate(taskDate);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      throw new TaskOperationError('invalid-date');
    }

    throw error;
  }

  return taskDate;
}

function validateTaskTitle(title) {
  if (typeof title !== 'string') {
    throw new TaskOperationError('invalid-title');
  }

  const normalizedTitle = title.trim();
  if (!normalizedTitle) {
    throw new TaskOperationError('invalid-title');
  }
  if (Array.from(normalizedTitle).length > 200) {
    throw new TaskOperationError('title-too-long');
  }

  return normalizedTitle;
}

function validateTaskId(taskId) {
  if (!Number.isSafeInteger(taskId) || taskId < 1) {
    throw new TaskOperationError('invalid-task-id');
  }

  return taskId;
}

function toTask(row) {
  return {
    id: Number(row.id),
    user_id: Number(row.user_id),
    task_date: row.task_date,
    title: row.title,
    is_completed: row.is_completed,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function findTaskByOwner(userId, taskId) {
  const row = database.prepare(`
    SELECT id, user_id, task_date, title, is_completed, created_at, updated_at
    FROM tasks
    WHERE user_id = ? AND id = ?
  `).get(userId, taskId);

  return row ? toTask(row) : null;
}

function getTasksForDate(userId, taskDate) {
  const ownerId = validateTaskUserId(userId);
  const date = validateTaskDate(taskDate);

  return database.prepare(`
    SELECT id, user_id, task_date, title, is_completed, created_at, updated_at
    FROM tasks
    WHERE user_id = ? AND task_date = ?
    ORDER BY id
  `).all(ownerId, date).map(toTask);
}

function addTask(userId, taskDate, title) {
  const ownerId = validateTaskUserId(userId);
  const date = validateTaskDate(taskDate);
  const normalizedTitle = validateTaskTitle(title);
  const timestamp = new Date().toISOString();

  const result = database.prepare(`
    INSERT INTO tasks (user_id, task_date, title, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
  `).run(ownerId, date, normalizedTitle, timestamp, timestamp);

  const task = findTaskByOwner(ownerId, Number(result.lastInsertRowid));
  if (!task) {
    throw new Error('Inserted task could not be retrieved');
  }

  return task;
}

function updateTask(userId, taskId, title) {
  const ownerId = validateTaskUserId(userId);
  const id = validateTaskId(taskId);
  const normalizedTitle = validateTaskTitle(title);
  const updatedAt = new Date().toISOString();

  const result = database.prepare(`
    UPDATE tasks
    SET title = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(normalizedTitle, updatedAt, id, ownerId);

  if (result.changes === 0) {
    throw new TaskOperationError('task-not-found');
  }

  const task = findTaskByOwner(ownerId, id);
  if (!task) {
    throw new TaskOperationError('task-not-found');
  }

  return task;
}

function deleteTask(userId, taskId) {
  const ownerId = validateTaskUserId(userId);
  const id = validateTaskId(taskId);

  const result = database.prepare(`
    DELETE FROM tasks
    WHERE id = ? AND user_id = ?
  `).run(id, ownerId);

  if (result.changes === 0) {
    throw new TaskOperationError('task-not-found');
  }

  return true;
}

function setTaskCompletion(userId, taskId, isCompleted) {
  const ownerId = validateTaskUserId(userId);
  const id = validateTaskId(taskId);
  if (typeof isCompleted !== 'boolean') {
    throw new TaskOperationError('invalid-completion');
  }

  const result = database.prepare(`
    UPDATE tasks
    SET is_completed = ?, updated_at = ?
    WHERE id = ? AND user_id = ?
  `).run(isCompleted ? 1 : 0, new Date().toISOString(), id, ownerId);

  if (result.changes === 0) {
    throw new TaskOperationError('task-not-found');
  }

  const task = findTaskByOwner(ownerId, id);
  if (!task) {
    throw new TaskOperationError('task-not-found');
  }

  return task;
}

function validateStatusDates(dates) {
  if (!Array.isArray(dates) || dates.length !== 7) {
    throw new TaskOperationError('invalid-date-list');
  }

  const validatedDates = dates.map(validateTaskDate);
  if (new Set(validatedDates).size !== validatedDates.length) {
    throw new TaskOperationError('invalid-date-list');
  }

  return validatedDates;
}

function getDateStatuses(userId, dates) {
  const ownerId = validateTaskUserId(userId);
  const validatedDates = validateStatusDates(dates);
  const timestamp = new Date().toISOString();
  const ensureDateStatus = database.prepare(`
    INSERT OR IGNORE INTO date_statuses (user_id, status_date, status, updated_at)
    VALUES (?, ?, NULL, ?)
  `);

  database.transaction(() => {
    for (const date of validatedDates) {
      ensureDateStatus.run(ownerId, date, timestamp);
    }
  })();

  const placeholders = validatedDates.map(() => '?').join(', ');
  const rows = database.prepare(`
    SELECT status_date, status
    FROM date_statuses
    WHERE user_id = ? AND status_date IN (${placeholders})
  `).all(ownerId, ...validatedDates);
  const statusesByDate = new Map(rows.map((row) => [row.status_date, row.status]));

  return validatedDates.map((date) => ({
    date,
    status: statusesByDate.get(date) ?? null
  }));
}

function setDateStatus(userId, statusDate, status) {
  const ownerId = validateTaskUserId(userId);
  const date = validateTaskDate(statusDate);
  if (status !== null && typeof status !== 'boolean') {
    throw new TaskOperationError('invalid-date-status');
  }

  const resultStatus = status === null ? null : (status ? 1 : 0);
  const updatedAt = new Date().toISOString();
  database.prepare(`
    INSERT INTO date_statuses (user_id, status_date, status, updated_at)
    VALUES (?, ?, ?, ?)
    ON CONFLICT (user_id, status_date) DO UPDATE
    SET status = excluded.status, updated_at = excluded.updated_at
  `).run(ownerId, date, resultStatus, updatedAt);

  return { date, status: resultStatus, updated_at: updatedAt };
}

function validateStreakUserId(userId) {
  if (!Number.isSafeInteger(userId) || userId < 1) {
    throw new StreakOperationError('unauthenticated');
  }

  return userId;
}

function ensureStreakRow(userId, timestamp) {
  database.prepare(`
    INSERT OR IGNORE INTO streak (
      user_id, status, started_at_utc_ms, longest_streak_ms, created_at, updated_at
    )
    VALUES (?, 'not_started', NULL, 0, ?, ?)
  `).run(userId, timestamp, timestamp);
}

function toStreak(row, now = Date.now()) {
  const startedAt = row.started_at_utc_ms === null
    ? null
    : Number(row.started_at_utc_ms);

  return {
    status: row.status,
    started_at_utc_ms: startedAt,
    current_streak_ms: row.status === 'running' && startedAt !== null
      ? Math.max(0, now - startedAt)
      : 0,
    longest_streak_ms: Number(row.longest_streak_ms),
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function getStreak(userId) {
  const ownerId = validateStreakUserId(userId);
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  const streak = database.transaction(() => {
    ensureStreakRow(ownerId, timestamp);
    return database.prepare(`
      SELECT status, started_at_utc_ms, longest_streak_ms, created_at, updated_at
      FROM streak
      WHERE user_id = ?
    `).get(ownerId);
  })();

  if (!streak) {
    throw new Error('Streak could not be initialized');
  }
  return toStreak(streak, now);
}

function startStreak(userId) {
  const ownerId = validateStreakUserId(userId);
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  const streak = database.transaction(() => {
    ensureStreakRow(ownerId, timestamp);
    const existing = database.prepare(`
      SELECT status, started_at_utc_ms, longest_streak_ms, created_at, updated_at
      FROM streak
      WHERE user_id = ?
    `).get(ownerId);

    if (existing.status === 'not_started') {
      database.prepare(`
        UPDATE streak
        SET status = 'running', started_at_utc_ms = ?, updated_at = ?
        WHERE user_id = ? AND status = 'not_started'
      `).run(now, timestamp, ownerId);
    }

    return database.prepare(`
      SELECT status, started_at_utc_ms, longest_streak_ms, created_at, updated_at
      FROM streak
      WHERE user_id = ?
    `).get(ownerId);
  })();

  if (!streak) {
    throw new Error('Streak could not be started');
  }
  return toStreak(streak, now);
}

function resetStreak(userId) {
  const ownerId = validateStreakUserId(userId);
  const now = Date.now();
  const timestamp = new Date(now).toISOString();
  const streak = database.transaction(() => {
    const existing = database.prepare(`
      SELECT status, started_at_utc_ms, longest_streak_ms, created_at
      FROM streak
      WHERE user_id = ?
    `).get(ownerId);
    if (!existing) {
      return null;
    }

    const elapsed = existing.status === 'running' && existing.started_at_utc_ms !== null
      ? Math.max(0, now - Number(existing.started_at_utc_ms))
      : 0;
    const longest = Math.max(Number(existing.longest_streak_ms), elapsed);

    database.prepare(`
      UPDATE streak
      SET status = 'not_started',
          started_at_utc_ms = NULL,
          longest_streak_ms = ?,
          updated_at = ?
      WHERE user_id = ?
    `).run(longest, timestamp, ownerId);

    return database.prepare(`
      SELECT status, started_at_utc_ms, longest_streak_ms, created_at, updated_at
      FROM streak
      WHERE user_id = ?
    `).get(ownerId);
  })();

  if (!streak) {
    return {
      status: 'not_started',
      started_at_utc_ms: null,
      current_streak_ms: 0,
      longest_streak_ms: 0,
      created_at: null,
      updated_at: null
    };
  }
  return toStreak(streak, now);
}

function findUserByUsername(username) {
  return database.prepare(`
    SELECT id, username, password_hash, password_salt
    FROM users
    WHERE username = ?
  `).get(username);
}

function closeDatabase() {
  if (database && database.open) {
    database.close();
  }

  database = null;
}

module.exports = {
  initializeDatabase,
  isDatabaseConnected,
  createUser,
  findUserByUsername,
  TaskOperationError,
  getTasksForDate,
  addTask,
  updateTask,
  deleteTask,
  setTaskCompletion,
  getDateStatuses,
  setDateStatus,
  StreakOperationError,
  getStreak,
  startStreak,
  resetStreak,
  closeDatabase
};
