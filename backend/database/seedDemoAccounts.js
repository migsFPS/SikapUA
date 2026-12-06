/**
 * EduShare Demo Account Seeder
 *
 * Seeds two pre-verified demo accounts into the database on server startup.
 * - student1@gmail.com  / Student1pogi   (role: student, email_verified: 1)
 * - teacher1@gmail.com  / Teacher1pangit  (role: teacher, email_verified: 1)
 *
 * Safe to call multiple times: uses INSERT OR IGNORE so existing rows are untouched.
 */

const { getDatabase, initializeDatabase } = require('./db');
const { hashPassword } = require('../utils/password');
const { encrypt } = require('../utils/crypto');

const DEMO_ACCOUNTS = [
  {
    fullName: 'Student Demo',
    email: 'student1@gmail.com',
    password: 'Student1pogi',
    role: 'student'
  },
  {
    fullName: 'Teacher Demo',
    email: 'teacher1@gmail.com',
    password: 'Teacher1pangit',
    role: 'teacher'
  }
];

async function seedDemoAccounts() {
  try {
    await initializeDatabase();
    const db = getDatabase();

    for (const account of DEMO_ACCOUNTS) {
      const cleanEmail = account.email.trim().toLowerCase();

      // Skip if account already exists
      const existing = await db.prepare('SELECT id FROM users WHERE email = ?').get(cleanEmail);
      if (existing) {
        console.log(`[EduShare Demo] Account already exists, skipping: ${cleanEmail}`);
        continue;
      }

      const passwordHash = await hashPassword(account.password);
      const sensitiveData = encrypt({
        registeredIp: '127.0.0.1',
        roleAssigned: account.role,
        accountNote: `EduShare demo ${account.role} account for ${account.fullName}`
      });
      const now = Date.now();

      await db.prepare(`
        INSERT INTO users (full_name, email, password_hash, role, email_verified, sensitive_data_encrypted, created_at, updated_at)
        VALUES (?, ?, ?, ?, 1, ?, ?, ?)
      `).run(account.fullName, cleanEmail, passwordHash, account.role, sensitiveData, now, now);

      console.log(`[EduShare Demo] Created demo account: ${cleanEmail} (${account.role})`);
    }
  } catch (err) {
    // Log but never crash the server over demo seeding
    console.error('[EduShare Demo] Failed to seed demo accounts:', err.message);
  }
}

module.exports = { seedDemoAccounts };
