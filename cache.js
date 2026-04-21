// Shared cache for user questions and replies
const userCache = new Map(); // userId -> Map(question -> reply)

module.exports = { userCache };
