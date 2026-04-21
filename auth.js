const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret';

function signToken(user) {
  return jwt.sign(
    { id: user.id, email: user.email, name: user.name },
    JWT_SECRET,
    {
      expiresIn: '2h',
    }
  );
}

function requireAuth(req, res, next) {
  const token = req.cookies.token;
  if (!token) return res.redirect('/signin');
  try {
    const payload = jwt.verify(token, JWT_SECRET);
    req.user = payload;
    next();
  } catch (err) {
    res.clearCookie('token', cookieOptions);
    return res.redirect('/signin');
  }
}

const cookieOptions = {
  httpOnly: true,
  sameSite: 'lax',
  secure: false, // set to true when serving over HTTPS
  maxAge: 1000 * 60 * 60 * 2, // 2 hours
};

module.exports = { signToken, requireAuth, cookieOptions };
