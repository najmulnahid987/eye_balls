const { app, BrowserWindow, ipcMain } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const isPackagedSqliteSmokeTest = process.env.EYEBALLS_SQLITE_SMOKE_TEST === '1';
if (isPackagedSqliteSmokeTest) {
  app.setPath(
    'userData',
    fs.mkdtempSync(path.join(os.tmpdir(), 'eyeballs-packaged-smoke-'))
  );
} else {
  app.setPath('userData', path.join(app.getPath('appData'), 'timer_me'));
}

const {
  closeDatabase,
  initializeDatabase,
  isDatabaseConnected,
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
  resetStreak
} = require('./database');
const {
  AuthenticationError,
  getSession,
  loginUser,
  logoutUser,
  registerUser
} = require('./auth');

let mainWindow;

function assertMainWindowSender(event) {
  if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) {
    throw new Error('Unauthorized IPC sender');
  }
}

function handleAuthentication(event, operation) {
  assertMainWindowSender(event);

  return Promise.resolve()
    .then(operation)
    .then((session) => ({ success: true, session }))
    .catch((error) => {
      if (error instanceof AuthenticationError) {
        return { success: false, code: error.code };
      }

      console.error('Authentication request failed:', error);
      throw error;
    });
}

function handleTaskRequest(event, operation) {
  assertMainWindowSender(event);
  const session = getSession();
  if (!session) {
    return { success: false, code: 'unauthenticated' };
  }

  try {
    return { success: true, result: operation(session.id) };
  } catch (error) {
    if (error instanceof TaskOperationError) {
      return { success: false, code: error.code };
    }

    console.error('Task operation failed:', error);
    throw error;
  }
}

function handleStreakRequest(event, operation) {
  assertMainWindowSender(event);
  const session = getSession();
  if (!session) {
    return { success: false, code: 'unauthenticated' };
  }

  try {
    return { success: true, result: operation(session.id) };
  } catch (error) {
    if (error instanceof StreakOperationError) {
      return { success: false, code: error.code };
    }

    console.error('Streak operation failed:', error);
    throw error;
  }
}

ipcMain.handle('app:get-version', (event) => {
  assertMainWindowSender(event);
  return app.getVersion();
});

ipcMain.handle('database:get-status', (event) => {
  assertMainWindowSender(event);
  return isDatabaseConnected();
});

ipcMain.handle('auth:register', (event, credentials) =>
  handleAuthentication(event, () => registerUser(credentials)));

ipcMain.handle('auth:login', (event, credentials) =>
  handleAuthentication(event, () => loginUser(credentials)));

ipcMain.handle('auth:get-session', (event) => {
  assertMainWindowSender(event);
  return getSession();
});

ipcMain.handle('auth:logout', (event) => {
  assertMainWindowSender(event);
  logoutUser();
  return null;
});

ipcMain.handle('tasks:get-for-date', (event, date) =>
  handleTaskRequest(event, (userId) => getTasksForDate(userId, date)));

ipcMain.handle('tasks:add', (event, date, title) =>
  handleTaskRequest(event, (userId) => addTask(userId, date, title)));

ipcMain.handle('tasks:update', (event, taskId, title) =>
  handleTaskRequest(event, (userId) => updateTask(userId, taskId, title)));

ipcMain.handle('tasks:delete', (event, taskId) =>
  handleTaskRequest(event, (userId) => deleteTask(userId, taskId)));

ipcMain.handle('tasks:set-completion', (event, taskId, isCompleted) =>
  handleTaskRequest(event, (userId) => setTaskCompletion(userId, taskId, isCompleted)));

ipcMain.handle('dates:get-statuses', (event, dates) =>
  handleTaskRequest(event, (userId) => getDateStatuses(userId, dates)));

ipcMain.handle('dates:set-status', (event, date, status) =>
  handleTaskRequest(event, (userId) => setDateStatus(userId, date, status)));

ipcMain.handle('streak:get', (event) =>
  handleStreakRequest(event, (userId) => getStreak(userId)));

ipcMain.handle('streak:start', (event) =>
  handleStreakRequest(event, (userId) => startStreak(userId)));

ipcMain.handle('streak:reset', (event) =>
  handleStreakRequest(event, (userId) => resetStreak(userId)));

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1100,
    height: 760,
    title: 'eyeBalls',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.loadFile('index.html');
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function runPackagedSqliteSmokeTest() {
  const Database = require('better-sqlite3');
  const smokeDatabase = new Database(
    path.join(app.getPath('userData'), 'sqlite-smoke.sqlite')
  );

  try {
    const journalMode = smokeDatabase.pragma('journal_mode = WAL', { simple: true });
    smokeDatabase.pragma('foreign_keys = ON');
    smokeDatabase.exec(`
      CREATE TABLE smoke_test (
        id INTEGER PRIMARY KEY,
        value TEXT NOT NULL
      )
    `);
    const result = smokeDatabase
      .prepare('INSERT INTO smoke_test (value) VALUES (?)')
      .run('native-load-ok');
    const row = smokeDatabase
      .prepare('SELECT value FROM smoke_test WHERE id = ?')
      .get(result.lastInsertRowid);

    if (
      journalMode !== 'wal' ||
      smokeDatabase.pragma('foreign_keys', { simple: true }) !== 1 ||
      !row ||
      row.value !== 'native-load-ok'
    ) {
      throw new Error('Packaged SQLite smoke test returned an unexpected result.');
    }

    console.info('Packaged SQLite smoke test passed.');
  } finally {
    smokeDatabase.close();
  }
}

app.whenReady().then(() => {
  initializeDatabase(path.join(app.getPath('userData'), 'productivity.sqlite'));
  if (isPackagedSqliteSmokeTest) {
    runPackagedSqliteSmokeTest();
    closeDatabase();
    app.quit();
    return;
  }

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
}).catch((error) => {
  console.error('Failed to initialize the application:', error);
  process.exitCode = 1;
  app.quit();
});

app.on('before-quit', closeDatabase);

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
