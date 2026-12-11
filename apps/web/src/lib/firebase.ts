const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY as string | undefined,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN as string | undefined,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID as string | undefined,
  appId: import.meta.env.VITE_FIREBASE_APP_ID as string | undefined,
};

export const firebaseEnabled = Boolean(config.apiKey && config.authDomain && config.projectId);

export async function signInWithFirebase(email: string, password: string): Promise<string> {
  if (!firebaseEnabled) throw new Error('Firebase n’est pas configuré.');

  // Import dynamique : le SDK Firebase n'est chargé que si la connexion Firebase est utilisée.
  const [{ getApps, initializeApp }, { getAuth, signInWithEmailAndPassword }] = await Promise.all([
    import('firebase/app'),
    import('firebase/auth'),
  ]);

  const app = getApps()[0] ?? initializeApp(config as Record<string, string>);
  const auth = getAuth(app);
  const credential = await signInWithEmailAndPassword(auth, email, password);
  return credential.user.getIdToken();
}
