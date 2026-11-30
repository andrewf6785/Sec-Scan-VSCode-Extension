// Deliberately vulnerable example for the SecScan CI demonstration.
// This file is not imported by the application.
export function findUser(db, req) {
    const username = req.query.username;
    return db.query("SELECT id, username FROM users WHERE username = '" + username + "'");
}
