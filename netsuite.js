const OAuth = require('oauth-1.0a');
const crypto = require('crypto');

const oauth = OAuth({
  consumer: {
    key: process.env.CLIENT_ID,
    secret: process.env.CLIENT_SECRET,
  },
  signature_method: 'HMAC-SHA256',
  hash_function(base_string, key) {
    return crypto
      .createHmac('sha256', key)
      .update(base_string)
      .digest('base64');
  },
});

function getAuthHeader(url, method) {
  const token = {
    key: process.env.TOKEN_ID,
    secret: process.env.TOKEN_SECRET,
  };

  const requestData = {
    url,
    method,
  };

  const auth = oauth.authorize(requestData, token);
  let header = oauth.toHeader(auth).Authorization;

  const realm = process.env.ACCOUNT_ID.replace('-', '_').toUpperCase();
  header = `OAuth realm="${realm}", ${header.substring(6)}`;
  //console.log(header);

  return { Authorization: header };
}

module.exports = { getAuthHeader };
