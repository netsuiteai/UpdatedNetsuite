const express = require('express');
const bcrypt = require('bcrypt');
const { pool } = require('../db');
const { signToken, requireAuth, cookieOptions } = require('../auth');
const { signupView, signinView } = require('../views');
const { userCache } = require('../cache');

const router = express.Router();

router.get('/signup', (req, res) => res.send(signupView()));

router.post('/signup', async (req, res) => {
  const { name, email, password } = req.body;
  if (!name || !email || !password)
    return res.send(signupView('All fields are required.'));
  try {
    const hash = await bcrypt.hash(password, 10);
    const { rows } = await pool.query(
      'INSERT INTO users (name, email, password_hash) VALUES ($1,$2,$3) RETURNING id, name, email',
      [name, email.toLowerCase().trim(), hash]
    );
    const user = rows[0];
    const token = signToken(user);
    res.cookie('token', token, cookieOptions);
    return res.redirect('/');
  } catch (err) {
    if (err.code === '23505') {
      return res.send(signupView('Email already registered. Try signing in.'));
    }
    console.error(err);
    return res.send(signupView('Something went wrong. Try again.'));
  }
});

router.get('/signin', (req, res) => res.send(signinView()));

router.post('/signin', async (req, res) => {
  const { email, password } = req.body;
  if (!email || !password)
    return res.send(signinView('Email and password required.'));
  try {
    const { rows } = await pool.query('SELECT * FROM users WHERE email=$1', [
      email.toLowerCase().trim(),
    ]);
    const user = rows[0];
    if (!user) return res.send(signinView('Invalid credentials.'));
    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.send(signinView('Invalid credentials.'));
    const token = signToken(user);
    res.cookie('token', token, cookieOptions);
    return res.redirect('/');
  } catch (err) {
    console.error(err);
    return res.send(signinView('Something went wrong. Try again.'));
  }
});

router.get('/logout', requireAuth, (req, res) => {
  // Clear cache for the user
  if (req.user && req.user.id) {
    userCache.delete(req.user.id);
  }
  res.clearCookie('token', cookieOptions);
  res.redirect('/signin');
});

router.get('/api/me', requireAuth, (req, res) => {
  res.json({ ok: true, user: req.user });
});

module.exports = router;
