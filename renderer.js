'use strict';

const versionElement = document.getElementById('app-version');

if (versionElement) {
  Promise.resolve()
    .then(() => window.appAPI.getVersion())
    .then((version) => {
      versionElement.textContent = `Version: ${version}`;
    })
    .catch(() => {
      versionElement.textContent = 'Version unavailable.';
    });
}

const databaseStatusElement = document.getElementById('database-status');

if (databaseStatusElement) {
  Promise.resolve()
    .then(() => window.appAPI.getDatabaseStatus())
    .then((isConnected) => {
      databaseStatusElement.textContent = isConnected
        ? 'Database: Connected'
        : 'Database: Disconnected';
    })
    .catch(() => {
      databaseStatusElement.textContent = 'Database: Disconnected';
    });
}

const loginScreen = document.getElementById('login-screen');
const registerScreen = document.getElementById('register-screen');
const sessionScreen = document.getElementById('session-screen');
const loginForm = document.getElementById('login-form');
const registerForm = document.getElementById('register-form');
const loginError = document.getElementById('login-error');
const registerError = document.getElementById('register-error');
const sessionUsername = document.getElementById('session-username');
const sessionError = document.getElementById('session-error');
const selectedDateLabel = document.getElementById('selected-date');
const weekDatesElement = document.getElementById('week-dates');
const taskForm = document.getElementById('task-form');
const taskTitleInput = document.getElementById('task-title');
const taskError = document.getElementById('task-error');
const taskEmpty = document.getElementById('task-empty');
const taskList = document.getElementById('task-list');
const taskCompletionCounter = document.getElementById('completion-counter');
const dateStatusCounters = document.getElementById('date-status-counters');
const dateStatusTotal = document.getElementById('date-status-total');
const dateStatusChecked = document.getElementById('date-status-checked');
const dateStatusUnchecked = document.getElementById('date-status-unchecked');
const dateStatusNone = document.getElementById('date-status-none');
const dateStatusMessage = document.getElementById('date-status-message');
const dateStatusError = document.getElementById('date-status-error');
const streakCurrent = document.getElementById('streak-current');
const streakLongest = document.getElementById('streak-longest');
const streakStatusElement = document.getElementById('streak-status');
const streakStatusIndicator = document.getElementById('streak-status-indicator');
const streakError = document.getElementById('streak-error');
const streakStartButton = document.getElementById('streak-start');
const streakResetButton = document.getElementById('streak-reset');

let selectedDate = window.productivityDateUtils.getLocalToday();
let taskRefreshSequence = 0;
let currentTasks = [];
let visibleDateKeys = [];
let dateStatuses = new Map();
let dateStatusButtons = new Map();
let pendingDateStatusDates = new Set();
let dateStatusState = 'loading';
let dateStatusRefreshSequence = 0;
const STREAK_REFRESH_INTERVAL_MS = 1000;
let streakRecord = null;
let streakDisplayInterval = null;
let streakRequestSequence = 0;

const authenticationErrorMessages = {
  'invalid-username': 'Use 3–32 letters, numbers, underscores, periods, or hyphens.',
  'invalid-password': 'Password must be at least 8 characters.',
  'username-taken': 'That username is already registered.',
  'invalid-credentials': 'Invalid username or password.'
};

function showScreen(screen) {
  loginScreen.hidden = screen !== 'login';
  registerScreen.hidden = screen !== 'register';
  sessionScreen.hidden = screen !== 'session';
}

function displaySession(session) {
  if (!session || typeof session.username !== 'string') {
    taskRefreshSequence += 1;
    dateStatusRefreshSequence += 1;
    resetStreakView();
    clearRenderedTasks();
    showScreen('login');
    dateStatuses = new Map();
    pendingDateStatusDates.clear();
    dateStatusState = 'loading';
    dateStatusError.textContent = '';
    updateDateStatusCounters();
    for (const [dateKey, button] of dateStatusButtons) {
      updateDateStatusButton(button, dateKey);
    }
    return;
  }

  sessionUsername.textContent = `Signed in as ${session.username}`;
  sessionError.textContent = '';
  showScreen('session');
  refreshTasks();
  refreshDateStatuses(visibleDateKeys);
  loadStreak();
}

const taskErrorMessages = {
  unauthenticated: 'Log in to manage tasks.',
  'invalid-date': 'The selected date is invalid.',
  'invalid-title': 'Enter a task title.',
  'title-too-long': 'Task titles must be 200 characters or fewer.',
  'invalid-task-id': 'That task could not be found.',
  'task-not-found': 'That task could not be found.',
  'invalid-completion': 'Unable to update this task.',
  'invalid-date-list': 'The displayed dates are invalid.',
  'invalid-date-status': 'That date status is invalid.'
};

function getDateStatusLabel(status) {
  if (status === null) {
    return 'None';
  }

  return status === 1 ? 'Checked' : 'Unchecked';
}

function getNextDateStatus(status) {
  if (status === null) {
    return 1;
  }

  return status === 1 ? 0 : null;
}

function updateDateStatusButton(button, dateKey) {
  if (dateStatusState !== 'ready') {
    button.disabled = true;
    button.removeAttribute('role');
    button.removeAttribute('aria-checked');
    const message = dateStatusState === 'loading' ? 'Loading' : 'Unavailable';
    button.textContent = message;
    button.setAttribute(
      'aria-label',
      `${message} status for ${window.productivityDateUtils.formatFullDate(dateKey)}`
    );
    return;
  }

  const status = dateStatuses.get(dateKey);
  const label = getDateStatusLabel(status);
  const nextLabel = getDateStatusLabel(getNextDateStatus(status));
  button.disabled = pendingDateStatusDates.has(dateKey);
  button.setAttribute('role', 'checkbox');
  button.setAttribute('aria-checked', status === null ? 'mixed' : String(status === 1));
  button.setAttribute(
    'aria-label',
    `Status for ${window.productivityDateUtils.formatFullDate(dateKey)}: ${label}. Activate to set ${nextLabel}.`
  );
  button.textContent = label;
  button.className = `date-status-button date-status-${label.toLowerCase()}`;
}

function updateDateStatusCounters() {
  dateStatusTotal.textContent = String(visibleDateKeys.length);
  dateStatusCounters.hidden = dateStatusState !== 'ready';
  dateStatusMessage.hidden = dateStatusState !== 'loading' || sessionScreen.hidden;
  dateStatusMessage.textContent = 'Loading date statuses...';

  if (dateStatusState !== 'ready') {
    return;
  }

  const counts = { checked: 0, unchecked: 0, none: 0 };
  for (const dateKey of visibleDateKeys) {
    const status = dateStatuses.get(dateKey);
    if (status === 1) {
      counts.checked += 1;
    } else if (status === 0) {
      counts.unchecked += 1;
    } else {
      counts.none += 1;
    }
  }

  dateStatusChecked.textContent = String(counts.checked);
  dateStatusUnchecked.textContent = String(counts.unchecked);
  dateStatusNone.textContent = String(counts.none);
}

function clearRenderedTasks(counterMessage = '0/0 completed') {
  currentTasks = [];
  taskList.replaceChildren();
  taskEmpty.hidden = true;
  taskCompletionCounter.textContent = counterMessage;
}

function updateCompletionCounter() {
  const completedCount = currentTasks.filter((task) => task.is_completed === 1).length;
  taskCompletionCounter.textContent = `${completedCount}/${currentTasks.length} completed`;
}

function renderTasks(tasks) {
  if (!Array.isArray(tasks)) {
    throw new TypeError('Expected a task list');
  }

  currentTasks = tasks;
  taskList.replaceChildren();
  taskEmpty.hidden = tasks.length !== 0;
  updateCompletionCounter();

  for (const task of tasks) {
    const item = document.createElement('li');
    item.className = 'task-item';

    const completionLabel = document.createElement('label');
    completionLabel.className = 'task-completion';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = task.is_completed === 1;

    const title = document.createElement('span');
    title.className = 'task-title';
    title.classList.toggle('completed', checkbox.checked);
    title.textContent = task.title;
    completionLabel.append(checkbox, title);
    item.append(completionLabel);

    checkbox.addEventListener('change', () =>
      updateTaskCompletion(task, checkbox, title));

    const editButton = document.createElement('button');
    editButton.type = 'button';
    editButton.textContent = 'Edit';
    editButton.setAttribute('aria-label', `Edit task: ${task.title}`);
    editButton.addEventListener('click', () => {
      const updatedTitle = window.prompt('Edit task title', task.title);
      if (updatedTitle !== null) {
        runTaskMutation(
          () => window.appAPI.updateTask(task.id, updatedTitle),
          'Unable to edit this task.'
        );
      }
    });

    const deleteButton = document.createElement('button');
    deleteButton.type = 'button';
    deleteButton.textContent = 'Delete';
    deleteButton.setAttribute('aria-label', `Delete task: ${task.title}`);
    deleteButton.addEventListener('click', () => {
      runTaskMutation(
        () => window.appAPI.deleteTask(task.id),
        'Unable to delete this task.'
      );
    });

    item.append(editButton, deleteButton);
    taskList.append(item);
  }
}

async function updateTaskCompletion(task, checkbox, title) {
  const isCompleted = checkbox.checked;
  if (isCompleted === (task.is_completed === 1)) {
    return;
  }

  checkbox.disabled = true;
  task.is_completed = isCompleted ? 1 : 0;
  title.classList.toggle('completed', isCompleted);
  updateCompletionCounter();
  taskError.textContent = '';

  let failureMessage = '';
  try {
    const response = await window.appAPI.setTaskCompletion(task.id, isCompleted);
    if (!response || response.success !== true) {
      failureMessage = taskErrorMessages[response && response.code]
        || 'Unable to update this task.';
    }
  } catch {
    failureMessage = 'Unable to update this task.';
  }

  await refreshTasks();
  if (failureMessage) {
    taskError.textContent = failureMessage;
  }
}

async function refreshTasks() {
  const requestSequence = ++taskRefreshSequence;
  const requestedDate = selectedDate;
  if (sessionScreen.hidden) {
    clearRenderedTasks();
    return false;
  }

  clearRenderedTasks('Loading tasks...');
  taskError.textContent = '';

  try {
    const response = await window.appAPI.getTasksForDate(requestedDate);
    if (
      requestSequence !== taskRefreshSequence ||
      requestedDate !== selectedDate ||
      sessionScreen.hidden
    ) {
      return null;
    }
    if (!response || response.success !== true) {
      taskError.textContent = taskErrorMessages[response && response.code]
        || 'Unable to load tasks for this date.';
      clearRenderedTasks('Completion status unavailable.');
      return false;
    }

    renderTasks(response.result);
    return true;
  } catch {
    if (requestSequence === taskRefreshSequence && !sessionScreen.hidden) {
      taskError.textContent = 'Unable to load tasks for this date.';
      clearRenderedTasks('Completion status unavailable.');
    }
    return false;
  }
}

async function runTaskMutation(request, fallbackMessage) {
  taskError.textContent = '';

  try {
    const response = await request();
    if (!response || response.success !== true) {
      taskError.textContent = taskErrorMessages[response && response.code]
        || fallbackMessage;
      return;
    }

    await refreshTasks();
  } catch {
    taskError.textContent = fallbackMessage;
  }
}

function renderDateSelector() {
  const dateUtils = window.productivityDateUtils;
  const weekDates = dateUtils.getWeekDates(selectedDate);
  const weekChanged = weekDates.join(',') !== visibleDateKeys.join(',');
  if (weekChanged) {
    visibleDateKeys = weekDates;
    dateStatuses = new Map();
    dateStatusState = 'loading';
    dateStatusError.textContent = '';
  }

  selectedDateLabel.textContent = dateUtils.formatFullDate(selectedDate);
  weekDatesElement.replaceChildren();
  dateStatusButtons = new Map();

  for (const dateKey of weekDates) {
    const entry = document.createElement('div');
    entry.className = 'date-entry';

    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'date-button';
    button.dataset.date = dateKey;
    button.setAttribute('aria-label', `Select ${dateUtils.formatFullDate(dateKey)}`);
    button.setAttribute('aria-pressed', String(dateKey === selectedDate));

    const weekday = document.createElement('span');
    weekday.className = 'date-weekday';
    weekday.textContent = dateUtils.formatWeekday(dateKey);

    const dayNumber = document.createElement('span');
    dayNumber.className = 'date-day-number';
    dayNumber.textContent = dateUtils.formatDayNumber(dateKey);

    button.append(weekday, dayNumber);

    const statusButton = document.createElement('button');
    statusButton.type = 'button';
    statusButton.className = 'date-status-button';
    updateDateStatusButton(statusButton, dateKey);
    statusButton.addEventListener('click', () => changeDateStatus(dateKey));
    dateStatusButtons.set(dateKey, statusButton);

    entry.append(button, statusButton);
    weekDatesElement.append(entry);
  }

  updateDateStatusCounters();
  if (weekChanged && !sessionScreen.hidden) {
    refreshDateStatuses(weekDates);
  }
}

async function refreshDateStatuses(dates) {
  const requestSequence = ++dateStatusRefreshSequence;
  const requestedDates = [...dates];
  if (sessionScreen.hidden || requestedDates.length !== 7) {
    return false;
  }

  dateStatusState = 'loading';
  updateDateStatusCounters();
  for (const [dateKey, button] of dateStatusButtons) {
    updateDateStatusButton(button, dateKey);
  }

  try {
    const response = await window.appAPI.getDateStatuses(requestedDates);
    if (
      requestSequence !== dateStatusRefreshSequence ||
      requestedDates.join(',') !== visibleDateKeys.join(',') ||
      sessionScreen.hidden
    ) {
      return null;
    }
    if (!response || response.success !== true || !Array.isArray(response.result)) {
      dateStatusState = 'error';
      dateStatusError.textContent = 'Unable to load date statuses.';
      updateDateStatusCounters();
      for (const [dateKey, button] of dateStatusButtons) {
        updateDateStatusButton(button, dateKey);
      }
      return false;
    }

    const nextStatuses = new Map();
    for (const row of response.result) {
      if (
        !row ||
        !requestedDates.includes(row.date) ||
        ![null, 0, 1].includes(row.status) ||
        nextStatuses.has(row.date)
      ) {
        throw new TypeError('Invalid date status response');
      }
      nextStatuses.set(row.date, row.status);
    }
    if (nextStatuses.size !== requestedDates.length) {
      throw new TypeError('Incomplete date status response');
    }

    dateStatuses = nextStatuses;
    dateStatusState = 'ready';
    dateStatusError.textContent = '';
    renderDateSelector();
    return true;
  } catch {
    if (
      requestSequence === dateStatusRefreshSequence &&
      requestedDates.join(',') === visibleDateKeys.join(',') &&
      !sessionScreen.hidden
    ) {
      dateStatusState = 'error';
      dateStatusError.textContent = 'Unable to load date statuses.';
      updateDateStatusCounters();
      for (const [dateKey, button] of dateStatusButtons) {
        updateDateStatusButton(button, dateKey);
      }
    }
    return false;
  }
}

async function changeDateStatus(dateKey) {
  if (dateStatusState !== 'ready') {
    return;
  }

  const button = dateStatusButtons.get(dateKey);
  if (!button || button.disabled || pendingDateStatusDates.has(dateKey)) {
    return;
  }

  pendingDateStatusDates.add(dateKey);
  const nextStatus = getNextDateStatus(dateStatuses.get(dateKey));
  dateStatuses.set(dateKey, nextStatus);
  updateDateStatusButton(button, dateKey);
  updateDateStatusCounters();
  dateStatusError.textContent = '';

  let saveFailed = false;
  try {
    const booleanStatus = nextStatus === null ? null : nextStatus === 1;
    const response = await window.appAPI.setDateStatus(dateKey, booleanStatus);
    if (
      !response ||
      response.success !== true ||
      !response.result ||
      response.result.status !== nextStatus
    ) {
      saveFailed = true;
    } else if (visibleDateKeys.includes(dateKey)) {
      dateStatuses.set(dateKey, response.result.status);
    }
  } catch {
    saveFailed = true;
  }

  if (saveFailed) {
    dateStatusError.textContent = 'Unable to save this date status. Refreshing...';
    const refreshed = await refreshDateStatuses(visibleDateKeys);
    dateStatusError.textContent = refreshed
      ? 'Unable to save this date status.'
      : 'Unable to save or verify this date status.';
  }

  pendingDateStatusDates.delete(dateKey);
  if (visibleDateKeys.includes(dateKey) && dateStatusState === 'ready') {
    const currentButton = dateStatusButtons.get(dateKey);
    if (currentButton) {
      updateDateStatusButton(currentButton, dateKey);
    }
    updateDateStatusCounters();
  }
}

function formatStreakTime(milliseconds) {
  const totalSeconds = Math.floor(Math.max(0, milliseconds) / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;

  return [hours, minutes, seconds]
    .map((part) => String(part).padStart(2, '0'))
    .join(':');
}

function clearStreakDisplayInterval() {
  if (streakDisplayInterval !== null) {
    window.clearInterval(streakDisplayInterval);
    streakDisplayInterval = null;
  }
}

function renderStreak() {
  if (!streakRecord) {
    streakCurrent.textContent = '00:00:00';
    streakLongest.textContent = '00:00:00';
    streakStatusElement.textContent = 'Not started';
    streakStatusIndicator.dataset.state = 'not_started';
    streakStartButton.hidden = true;
    streakResetButton.hidden = true;
    return;
  }

  const running = streakRecord.status === 'running';
  const elapsed = running
    ? Math.max(0, Date.now() - streakRecord.started_at_utc_ms)
    : 0;
  streakCurrent.textContent = formatStreakTime(elapsed);
  streakLongest.textContent = formatStreakTime(
    Math.max(streakRecord.longest_streak_ms, elapsed)
  );
  streakStatusElement.textContent = running ? 'Running' : 'Not started';
  streakStatusIndicator.dataset.state = streakRecord.status;
  streakStartButton.hidden = running;
  streakResetButton.hidden = !running;

  if (running && document.visibilityState === 'visible') {
    if (streakDisplayInterval === null) {
      streakDisplayInterval = window.setInterval(renderStreak, STREAK_REFRESH_INTERVAL_MS);
    }
  } else {
    clearStreakDisplayInterval();
  }
}

function resetStreakView() {
  streakRequestSequence += 1;
  clearStreakDisplayInterval();
  streakRecord = null;
  streakError.textContent = '';
  streakStartButton.disabled = false;
  streakResetButton.disabled = false;
  streakStartButton.hidden = true;
  streakResetButton.hidden = true;
  streakCurrent.textContent = '00:00:00';
  streakLongest.textContent = '00:00:00';
  streakStatusElement.textContent = 'Not started';
  streakStatusIndicator.dataset.state = 'not_started';
}

async function loadStreak() {
  const requestSequence = ++streakRequestSequence;
  streakStartButton.disabled = true;
  streakResetButton.disabled = true;
  streakError.textContent = '';

  try {
    const response = await window.appAPI.getStreak();
    if (requestSequence !== streakRequestSequence || sessionScreen.hidden) {
      return;
    }
    if (!response || response.success !== true || !response.result) {
      throw new Error('Unable to retrieve streak');
    }

    streakRecord = response.result;
    streakStartButton.disabled = false;
    streakResetButton.disabled = false;
    renderStreak();
  } catch {
    if (requestSequence === streakRequestSequence && !sessionScreen.hidden) {
      streakError.textContent = 'Unable to load your streak.';
      streakStartButton.disabled = false;
      streakResetButton.disabled = false;
      streakStartButton.hidden = false;
      streakResetButton.hidden = true;
    }
  }
}

async function runStreakOperation(operation, fallbackMessage) {
  const requestSequence = ++streakRequestSequence;
  streakStartButton.disabled = true;
  streakResetButton.disabled = true;
  streakError.textContent = '';

  try {
    const response = await operation();
    if (requestSequence !== streakRequestSequence || sessionScreen.hidden) {
      return false;
    }
    if (!response || response.success !== true || !response.result) {
      streakError.textContent = fallbackMessage;
      return false;
    }

    streakRecord = response.result;
    renderStreak();
    return true;
  } catch {
    streakError.textContent = fallbackMessage;
    return false;
  } finally {
    if (requestSequence === streakRequestSequence && !sessionScreen.hidden && streakRecord) {
      streakStartButton.disabled = false;
      streakResetButton.disabled = false;
    }
  }
}

function startStreakFromUI() {
  if (
    streakStartButton.disabled ||
    (streakRecord && streakRecord.status === 'running')
  ) {
    return;
  }

  runStreakOperation(
    () => window.appAPI.startStreak(),
    'Unable to start your streak.'
  );
}

function resetStreakFromUI() {
  if (
    streakResetButton.disabled ||
    !streakRecord ||
    streakRecord.status !== 'running'
  ) {
    return;
  }
  if (!window.confirm('Reset your current streak? Your longest streak will be preserved.')) {
    return;
  }

  runStreakOperation(
    () => window.appAPI.resetStreak(),
    'Unable to reset your streak.'
  );
}

function handleStreakVisibilityChange() {
  if (document.visibilityState === 'visible') {
    renderStreak();
  } else {
    clearStreakDisplayInterval();
  }
}

function showAuthenticationResult(result, errorElement) {
  if (!result || result.success !== true) {
    const code = result && result.code;
    errorElement.textContent = authenticationErrorMessages[code]
      || 'The request could not be completed. Please try again.';
    return;
  }

  displaySession(result.session);
}

function selectDate(dateKey) {
  window.productivityDateUtils.parseLocalDate(dateKey);
  selectedDate = dateKey;
  renderDateSelector();
  if (!sessionScreen.hidden) {
    refreshTasks();
  }
}

renderDateSelector();
renderStreak();

streakStartButton.addEventListener('click', startStreakFromUI);
streakResetButton.addEventListener('click', resetStreakFromUI);
document.addEventListener('visibilitychange', handleStreakVisibilityChange);
window.addEventListener('beforeunload', clearStreakDisplayInterval);

document.getElementById('previous-week').addEventListener('click', () => {
  selectDate(window.productivityDateUtils.addDays(selectedDate, -7));
});

document.getElementById('next-week').addEventListener('click', () => {
  selectDate(window.productivityDateUtils.addDays(selectedDate, 7));
});

document.getElementById('today-button').addEventListener('click', () => {
  selectDate(window.productivityDateUtils.getLocalToday());
});

weekDatesElement.addEventListener('click', (event) => {
  const button = event.target.closest('button[data-date]');
  if (button && weekDatesElement.contains(button)) {
    selectDate(button.dataset.date);
  }
});

document.getElementById('show-register').addEventListener('click', () => {
  loginError.textContent = '';
  registerError.textContent = '';
  showScreen('register');
});

document.getElementById('show-login').addEventListener('click', () => {
  loginError.textContent = '';
  registerError.textContent = '';
  showScreen('login');
});

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginError.textContent = '';

  const username = document.getElementById('login-username').value;
  const passwordInput = document.getElementById('login-password');

  try {
    const result = await window.appAPI.login({ username, password: passwordInput.value });
    showAuthenticationResult(result, loginError);
    if (result && result.success) {
      loginForm.reset();
    }
  } catch {
    loginError.textContent = 'Login could not be completed. Please try again.';
  } finally {
    passwordInput.value = '';
  }
});

registerForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  registerError.textContent = '';

  const username = document.getElementById('register-username').value;
  const passwordInput = document.getElementById('register-password');

  try {
    const result = await window.appAPI.register({ username, password: passwordInput.value });
    showAuthenticationResult(result, registerError);
    if (result && result.success) {
      registerForm.reset();
    }
  } catch {
    registerError.textContent = 'Registration could not be completed. Please try again.';
  } finally {
    passwordInput.value = '';
  }
});

document.getElementById('logout-button').addEventListener('click', async () => {
  sessionError.textContent = '';

  try {
    await window.appAPI.logout();
    resetStreakView();
    loginForm.reset();
    registerForm.reset();
    taskRefreshSequence += 1;
    dateStatusRefreshSequence += 1;
    clearRenderedTasks();
    showScreen('login');
    dateStatuses = new Map();
    pendingDateStatusDates.clear();
    dateStatusState = 'loading';
    dateStatusError.textContent = '';
    updateDateStatusCounters();
    for (const [dateKey, button] of dateStatusButtons) {
      updateDateStatusButton(button, dateKey);
    }
  } catch {
    sessionError.textContent = 'Logout could not be completed. Please try again.';
  }
});

taskForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  taskError.textContent = '';

  const title = taskTitleInput.value.trim();
  if (!title) {
    taskError.textContent = taskErrorMessages['invalid-title'];
    return;
  }
  if (Array.from(title).length > 200) {
    taskError.textContent = taskErrorMessages['title-too-long'];
    return;
  }

  try {
    const response = await window.appAPI.addTask(selectedDate, title);
    if (!response || response.success !== true) {
      taskError.textContent = taskErrorMessages[response && response.code]
        || 'Unable to add this task.';
      return;
    }

    taskForm.reset();
    await refreshTasks();
  } catch {
    taskError.textContent = 'Unable to add this task.';
  }
});

Promise.resolve()
  .then(() => window.appAPI.getSession())
  .then(displaySession)
  .catch(() => {
    showScreen('login');
    loginError.textContent = 'Unable to check the current session.';
  });
