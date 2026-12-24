import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { onAuthStateChanged } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '../src/config/firebase';
import AuthScreen from '../src/screens/AuthScreen';
import PassengerDashboardScreen from '../src/screens/PassengerDashboardScreen';
import DriverDashboardScreen from '../src/screens/DriverDashboardScreen';

export default function AppIndex() {
    const [currentScreen, setCurrentScreen] = useState<'Auth' | 'Passenger' | 'Driver'>('Auth');
    const [initializing, setInitializing] = useState(true);
    const bootCheckedRef = useRef(false);

    useEffect(() => {
        const unsubscribe = onAuthStateChanged(auth, async (user) => {
            if (!bootCheckedRef.current) {
                bootCheckedRef.current = true;
                if (user) {
                    try {
                        const userDocSnap = await getDoc(doc(db, 'Users', user.uid));
                        if (userDocSnap.exists()) {
                            const role = userDocSnap.data().role;
                            setCurrentScreen(role === 'Sürücü' ? 'Driver' : 'Passenger');
                        } else {
                            setCurrentScreen('Auth');
                        }
                    } catch (err) {
                        console.error('Oturum geri yükleme hatası:', err);
                        setCurrentScreen('Auth');
                    }
                } else {
                    setCurrentScreen('Auth');
                }
                setInitializing(false);
                return;
            }

            if (!user) {
                setCurrentScreen('Auth');
            }
        });

        return () => unsubscribe();
    }, []);

    const handleLogin = (role: 'Yolcu' | 'Sürücü') => {
        if (role === 'Yolcu') setCurrentScreen('Passenger');
        else setCurrentScreen('Driver');
    };

    const handleLogout = () => {
        setCurrentScreen('Auth');
    };

    if (initializing) {
        return (
            <View style={[styles.container, styles.loadingContainer]}>
                <ActivityIndicator size="large" color="#FF9800" />
                <Text style={styles.loadingText}>Oturum kontrol ediliyor...</Text>
            </View>
        );
    }

    return (
        <View style={styles.container}>
            {currentScreen === 'Auth' && <AuthScreen onLogin={handleLogin} />}
            {currentScreen === 'Passenger' && <PassengerDashboardScreen onLogout={handleLogout} />}
            {currentScreen === 'Driver' && <DriverDashboardScreen onLogout={handleLogout} />}
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#121212',
    },
    loadingContainer: {
        justifyContent: 'center',
        alignItems: 'center',
    },
    loadingText: {
        color: '#AAAAAA',
        marginTop: 12,
        fontSize: 15,
    },
});
