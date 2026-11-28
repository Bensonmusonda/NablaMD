import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { type Firestore, getFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

interface FirebaseAppletConfigFile {
  projectId?: string;
  firestoreDatabaseId?: string;
}

let cachedConfig: { projectId: string; firestoreDatabaseId: string } | null = null;
let cachedAdminDb: Firestore | null = null;

function loadFirebaseAppletConfig(): { projectId: string; firestoreDatabaseId: string } {
  if (cachedConfig) return cachedConfig;

  const configPath = path.resolve(__dirname, '..', 'firebase-applet-config.json');
  let fileConfig: FirebaseAppletConfigFile = {};
  if (fs.existsSync(configPath)) {
    const raw = fs.readFileSync(configPath, 'utf8');
    fileConfig = JSON.parse(raw) as FirebaseAppletConfigFile;
  }

  const projectId =
    process.env.FIREBASE_PROJECT_ID?.trim() || fileConfig.projectId?.trim() || '';
  const firestoreDatabaseId =
    process.env.FIREBASE_FIRESTORE_DATABASE_ID?.trim() ||
    fileConfig.firestoreDatabaseId?.trim() ||
    '';

  if (!projectId || projectId === 'remixed-project-id') {
    throw new Error('Firebase projectId is not configured in firebase-applet-config.json.');
  }

  if (firestoreDatabaseId === 'remixed-firestore-database-id') {
    throw new Error(
      'Firebase firestoreDatabaseId is still a placeholder in firebase-applet-config.json.'
    );
  }

  cachedConfig = { projectId, firestoreDatabaseId };
  return cachedConfig;
}

/**
 * Returns the server-side Firebase Admin Firestore instance bound explicitly to the
 * named database ID from firebase-applet-config.json (never the default database when
 * a named database ID is configured). Uses Application Default Credentials (no keys).
 */
export function getAdminFirestore(): Firestore {
  if (cachedAdminDb) return cachedAdminDb;

  const { projectId, firestoreDatabaseId } = loadFirebaseAppletConfig();
  const app = getApps().length > 0 ? getApp() : initializeApp({ projectId });

  cachedAdminDb =
    firestoreDatabaseId && firestoreDatabaseId !== '(default)'
      ? getFirestore(app, firestoreDatabaseId)
      : getFirestore(app);

  return cachedAdminDb;
}
