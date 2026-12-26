'use strict';

const { randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const { createUser, findUserByUsername } = require('./database');

const scryptAsync = promisify(scrypt);
const SALT_LENGTH = 16;
const HASH_LENGTH = 64;
const USERNAME_PATTERN = /^[A-Za-z0-9_.-]+$/;

let currentSession = null;

class AuthenticationError extends Error {
  constructor(code) {
    super(code);
    this.name = 'AuthenticationError';
    this.code = code;
  }
}

function normalizeUsername(value) {
  const username = typeof value === 'string' ? value.trim() : '';
  if (
    username.length < 3 ||
    username.length > 32 ||
    !USERNAME_PATTERN.test(username)
  ) {
    throw new AuthenticationError('invalid-username');
  }

  return username;
}

function validatePassword(value) {
  if (typeof value !== 'string' || value.length < 8) {
    throw new AuthenticationError('invalid-password');
  }

  return value;
}

async function derivePasswordHash(password, salt) {
  return scryptAsync(password, salt, HASH_LENGTH);
}

async function registerUser(credentials) {
  const username = normalizeUsername(credentials && credentials.username);
  const password = validatePassword(credentials && credentials.password);
  const salt = randomBytes(SALT_LENGTH);
  const passwordHash = await derivePasswordHash(password, salt);

  let userId;
  try {
    userId = createUser(
      username,
      passwordHash.toString('hex'),
      salt.toString('hex'),
      new Date().toISOString()
    );
  } catch (error) {
    if (error && error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
      throw new AuthenticationError('username-taken');
    }

    throw error;
  }

  currentSession = { id: Number(userId), username };
  return getSession();
}

async function loginUser(credentials) {
  const rawUsername = credentials && credentials.username;
  const username = typeof rawUsername === 'string' ? rawUsername.trim() : '';
  const password = credentials && credentials.password;

  if (
    username.length < 3 ||
    username.length > 32 ||
    !USERNAME_PATTERN.test(username) ||
    typeof password !== 'string'
  ) {
    throw new AuthenticationError('invalid-credentials');
  }

  const user = findUserByUsername(username);
  if (!user) {
    throw new AuthenticationError('invalid-credentials');
  }

  const salt = Buffer.from(user.password_salt, 'hex');
  const storedHash = Buffer.from(user.password_hash, 'hex');
  if (salt.length !== SALT_LENGTH || storedHash.length !== HASH_LENGTH) {
    throw new AuthenticationError('invalid-credentials');
  }

  const passwordHash = await derivePasswordHash(password, salt);
  if (!timingSafeEqual(passwordHash, storedHash)) {
    throw new AuthenticationError('invalid-credentials');
  }

  currentSession = { id: Number(user.id), username: user.username };
  return getSession();
}

function getSession() {
  return currentSession ? { ...currentSession } : null;
}

function logoutUser() {
  currentSession = null;
}

module.exports = {
  AuthenticationError,
  registerUser,
  loginUser,
  getSession,
  logoutUser
};
