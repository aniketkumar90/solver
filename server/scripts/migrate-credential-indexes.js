import 'dotenv/config';
import mongoose from 'mongoose';
import { connectToDatabase } from '../database.js';
import { applyCredentialIndexes, inspectCredentialIndexData } from './credential-index-migration.js';

const apply = process.argv.includes('--apply');
const databaseConfirmed = process.argv.includes('--confirm-target');

async function main() {
  const connection = await connectToDatabase();
  try {
    const db = connection.db;
    const inspection = await inspectCredentialIndexData(db);
    if (!apply) {
      console.log(JSON.stringify({ mode: 'dry-run', databaseName: connection.name, inspection }, null, 2));
      return;
    }
    const result = await applyCredentialIndexes(db, { inspection, approved: true, databaseConfirmed });
    console.log(JSON.stringify({ mode: 'apply', databaseName: connection.name, inspection, result }, null, 2));
    if (result.status !== 'applied') process.exitCode = 1;
  } finally {
    await mongoose.disconnect().catch(() => {});
  }
}

main().catch(error => {
  console.error('Credential index migration failed:', error.message);
  process.exitCode = 1;
});
