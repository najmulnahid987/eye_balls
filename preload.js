'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('appAPI', {
  getVersion: () => ipcRenderer.invoke('app:get-version'),
  getDatabaseStatus: () => ipcRenderer.invoke('database:get-status'),
  register: (credentials) => ipcRenderer.invoke('auth:register', credentials),
  login: (credentials) => ipcRenderer.invoke('auth:login', credentials),
  getSession: () => ipcRenderer.invoke('auth:get-session'),
  logout: () => ipcRenderer.invoke('auth:logout'),
  getTasksForDate: (date) => ipcRenderer.invoke('tasks:get-for-date', date),
  addTask: (date, title) => ipcRenderer.invoke('tasks:add', date, title),
  updateTask: (taskId, title) => ipcRenderer.invoke('tasks:update', taskId, title),
  deleteTask: (taskId) => ipcRenderer.invoke('tasks:delete', taskId),
  setTaskCompletion: (taskId, isCompleted) =>
    ipcRenderer.invoke('tasks:set-completion', taskId, isCompleted),
  getDateStatuses: (dates) => ipcRenderer.invoke('dates:get-statuses', dates),
  setDateStatus: (date, status) => ipcRenderer.invoke('dates:set-status', date, status),
  getStreak: () => ipcRenderer.invoke('streak:get'),
  startStreak: () => ipcRenderer.invoke('streak:start'),
  resetStreak: () => ipcRenderer.invoke('streak:reset')
});
