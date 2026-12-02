import { getApp, getApps, initializeApp } from "firebase/app";
import { GoogleAuthProvider, getAuth, onAuthStateChanged, signInWithPopup, signOut, type User } from "firebase/auth";
import { doc, getDoc, getFirestore, setDoc } from "firebase/firestore";
import { deleteObject, getDownloadURL, getStorage, ref, uploadBytesResumable } from "firebase/storage";
import type { MaterialCategory, WorkspaceData } from "./models";
import { sanitizeWorkspace } from "./storage";

const projectId = import.meta.env.VITE_FIREBASE_PROJECT_ID || "simulc";

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY || "AIzaSyCYPUusBYbenK_S6reyA0v_0cfBpyaqvUI",
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN || "simulc.firebaseapp.com",
  projectId,
  appId: import.meta.env.VITE_FIREBASE_APP_ID || "1:675965001111:web:7ba01e0fc3aab23f1bb8d2",
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET || `${projectId}.firebasestorage.app`,
};

export const firebaseConfigured = Object.values(config).every(Boolean);
const app = firebaseConfigured ? (getApps().length ? getApp() : initializeApp(config)) : null;
export const firebaseAuth = app ? getAuth(app) : null;
const firestore = app ? getFirestore(app) : null;
const storage = app ? getStorage(app) : null;

const MAX_DOC_RAW_TEXT_CHARS = 12_000;
const MAX_CLOUD_BYTES = 900_000;
const MAX_PRIVATE_MATERIAL_BYTES = 55 * 1024 * 1024;
const ALLOWED_MATERIAL_MIMES = new Set(["application/pdf", "image/jpeg", "image/png", "image/webp"]);

export const watchCloudAuth = (callback: (user: User | null) => void) =>
  firebaseAuth ? onAuthStateChanged(firebaseAuth, callback) : () => undefined;

export const loginWithGoogle = async () => {
  if (!firebaseAuth) throw new Error("Firebase ainda não foi configurado para este site.");
  await signInWithPopup(firebaseAuth, new GoogleAuthProvider());
};

export const logoutCloud = async () => {
  if (firebaseAuth) await signOut(firebaseAuth);
};

export const readCloudWorkspace = async (uid: string): Promise<WorkspaceData | null> => {
  if (!firestore) return null;
  const snapshot = await getDoc(doc(firestore, "users", uid, "workspaces", "main"));
  if (!snapshot.exists()) return null;
  return sanitizeWorkspace(snapshot.data().workspace);
};

const prepareWorkspaceForCloud = (workspace: WorkspaceData): WorkspaceData => ({
  ...workspace,
  documents: workspace.documents.map((item) =>
    item.rawText.length > MAX_DOC_RAW_TEXT_CHARS
      ? { ...item, rawText: `${item.rawText.slice(0, MAX_DOC_RAW_TEXT_CHARS)}\n[...texto truncado na sincronização na nuvem]` }
      : item,
  ),
});

export const writeCloudWorkspace = async (uid: string, workspace: WorkspaceData) => {
  if (!firestore) throw new Error("Firebase não configurado.");
  const payload = prepareWorkspaceForCloud(workspace);
  const bytes = new TextEncoder().encode(JSON.stringify(payload)).length;
  if (bytes > MAX_CLOUD_BYTES) {
    throw new Error(
      "Espaço de trabalho passou do limite seguro de 900 KB para um documento. Exporte um backup JSON antes de remover documentos antigos.",
    );
  }
  await setDoc(doc(firestore, "users", uid, "workspaces", "main"), {
    workspace: payload,
    updatedAt: new Date().toISOString(),
  });
};

const safeStorageFilename = (name: string): string =>
  name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 120) || "arquivo.pdf";

export const uploadPrivateMaterial = async (
  uid: string,
  category: MaterialCategory,
  file: File,
  onProgress?: (percent: number) => void,
): Promise<{ storagePath: string; sizeBytes: number; mimeType: string }> => {
  if (!storage) throw new Error("Firebase Storage não está configurado.");
  const mimeType = file.type || (file.name.toLowerCase().endsWith(".pdf") ? "application/pdf" : "");
  if (!ALLOWED_MATERIAL_MIMES.has(mimeType)) {
    throw new Error(`Formato não suportado para ${file.name}. Envie apenas PDF, JPG, PNG ou WebP.`);
  }
  if (file.size > MAX_PRIVATE_MATERIAL_BYTES) {
    throw new Error(`${file.name} excede o limite de 55 MB por arquivo.`);
  }

  const uniquePrefix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const storagePath = `users/${uid}/materials/${category}/${uniquePrefix}_${safeStorageFilename(file.name)}`;
  const targetRef = ref(storage, storagePath);

  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(targetRef, file, { contentType: mimeType });
    task.on(
      "state_changed",
      (snapshot) => {
        if (snapshot.totalBytes > 0) {
          onProgress?.(Math.round((snapshot.bytesTransferred / snapshot.totalBytes) * 100));
        }
      },
      (error) => reject(error),
      () => resolve(),
    );
  });

  return { storagePath, sizeBytes: file.size, mimeType };
};

export const getPrivateMaterialUrl = async (storagePath: string): Promise<string> => {
  if (!storage) throw new Error("Firebase Storage não está configurado.");
  return getDownloadURL(ref(storage, storagePath));
};

export const deletePrivateMaterial = async (storagePath: string): Promise<void> => {
  if (!storage) throw new Error("Firebase Storage não está configurado.");
  await deleteObject(ref(storage, storagePath));
};
