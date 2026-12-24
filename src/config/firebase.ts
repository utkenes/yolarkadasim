import { getApp, getApps, initializeApp } from 'firebase/app';
// @ts-ignore - getReactNativePersistence React Native bundle içinde mevcuttur
import { Auth, getAuth, getReactNativePersistence, initializeAuth } from 'firebase/auth';
import ReactNativeAsyncStorage from '@react-native-async-storage/async-storage';
import { getFirestore } from 'firebase/firestore';

const firebaseConfig = {
    apiKey: process.env.EXPO_PUBLIC_FIREBASE_API_KEY || "AIzaSyBJ2-7Ar9jBA1pzcflp5qIKN_tmDRItONo",
    authDomain: process.env.EXPO_PUBLIC_FIREBASE_AUTH_DOMAIN || "mobilprojev1.firebaseapp.com",
    projectId: process.env.EXPO_PUBLIC_FIREBASE_PROJECT_ID || "mobilprojev1",
    storageBucket: process.env.EXPO_PUBLIC_FIREBASE_STORAGE_BUCKET || "mobilprojev1.firebasestorage.app",
    messagingSenderId: process.env.EXPO_PUBLIC_FIREBASE_MESSAGING_SENDER_ID || "73016736023",
    appId: process.env.EXPO_PUBLIC_FIREBASE_APP_ID || "1:73016736023:web:784ec34ed742c5b1159f52"
};

// Fast Refresh sırasında tekrar başlatma (already-initialized) hatasını önle
const isAlreadyInitialized = getApps().length > 0;
const app = isAlreadyInitialized ? getApp() : initializeApp(firebaseConfig);

let authInstance: Auth;
if (isAlreadyInitialized) {
    authInstance = getAuth(app);
} else {
    try {
        authInstance = initializeAuth(app, {
            persistence: getReactNativePersistence(ReactNativeAsyncStorage)
        });
    } catch {
        authInstance = getAuth(app);
    }
}

export const auth = authInstance;
export const db = getFirestore(app);
