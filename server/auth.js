// Login checks. Every route that needs a user goes through one of these.
// The five roles, written in one place so they are not misspelled.
const ROLES = {
  OWNER: 'owner',
  FOREMAN: 'foreman',
  CUSTODIAN: 'custodian',
  PURCHASER: 'purchaser',
  VERIFIER: 'verifier',
};

// Lets the request continue only when someone is logged in.
// next() means "OK, go on". 401 means "please log in".
function requireLogin(req, res, next) {
  if (!req.session || !req.session.user) {
    return res.status(401).json({ error: 'Please log in.' });
  }
  next();
}

// Usage: router.post('/approve', requireRole(ROLES.OWNER), handler)
// "...allowed" collects every role you pass in into one list. The result is a new check
// function that Express runs before the handler.
function requireRole(...allowed) {
  function checkRole(req, res, next) {
    const user = req.session && req.session.user;
    if (!user) return res.status(401).json({ error: 'Please log in.' });
    // 403: logged in, but this role is not allowed.
    if (!allowed.includes(user.role)) {
      return res.status(403).json({ error: 'Your role cannot do this.' });
    }
    next();
  }
  return checkRole;
}

module.exports = { ROLES, requireLogin, requireRole };
