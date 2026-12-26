import DateTimePicker from '@react-native-community/datetimepicker';
import * as Location from 'expo-location';
import { addDoc, collection, deleteDoc, doc, getDoc, onSnapshot, query, setDoc, updateDoc, where } from 'firebase/firestore';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Animated,
    KeyboardAvoidingView,
    Modal,
    PanResponder,
    Platform,
    SafeAreaView,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import MapView, { Marker, Polyline } from 'react-native-maps';
import AStarComparisonCard from '../components/algorithms/AStarComparisonCard';
import TspBenchmarkLab from '../components/algorithms/TspBenchmarkLab';
import RideChatModal, { ChatContextTarget } from '../components/chat/RideChatModal';
import { auth, db } from '../config/firebase';
import {
    interpolateAlongPolyline,
    useRoadGeometry,
} from '../services/roadGeometryService';
import { calculateSuggestedPrice } from '../utils/pricing';
import { calculateRoute, CITY_NAMES } from '../utils/routing';

type TabType = 'YeniSefer' | 'Seferlerim' | 'TSPLab' | 'Harita' | 'Talepler' | 'Kazanc' | 'Profil';

const SwipeToggle = ({ isOnline, onToggle, loading }: { isOnline: boolean, onToggle: () => void, loading: boolean }) => {
    const slideWidth = 140;
    const thumbWidth = 44;
    const maxSlide = slideWidth - thumbWidth;

    const pan = React.useRef(new Animated.Value(isOnline ? maxSlide : 0)).current;

    const isOnlineRef = React.useRef(isOnline);
    const loadingRef = React.useRef(loading);
    const onToggleRef = React.useRef(onToggle);

    React.useEffect(() => {
        isOnlineRef.current = isOnline;
        loadingRef.current = loading;
        onToggleRef.current = onToggle;
    }, [isOnline, loading, onToggle]);

    React.useEffect(() => {
        Animated.spring(pan, {
            toValue: isOnline ? maxSlide : 0,
            useNativeDriver: false,
            friction: 8,
            tension: 40
        }).start();
    }, [isOnline]);

    const panResponder = React.useRef(
        PanResponder.create({
            onStartShouldSetPanResponder: () => true,
            onPanResponderMove: (_, gestureState) => {
                if (loadingRef.current) return;
                const online = isOnlineRef.current;
                let newX = (online ? maxSlide : 0) + gestureState.dx;
                if (newX < 0) newX = 0;
                if (newX > maxSlide) newX = maxSlide;
                pan.setValue(newX);
            },
            onPanResponderRelease: (_, gestureState) => {
                if (loadingRef.current) return;
                const online = isOnlineRef.current;
                let currentX = (online ? maxSlide : 0) + gestureState.dx;
                if (!online && currentX > maxSlide * 0.65) {
                    onToggleRef.current();
                } else if (online && currentX < maxSlide * 0.35) {
                    onToggleRef.current();
                } else {
                    Animated.spring(pan, {
                        toValue: online ? maxSlide : 0,
                        useNativeDriver: false,
                        friction: 8,
                        tension: 40
                    }).start();
                }
            },
        })
    ).current;

    return (
        <View style={{
            width: slideWidth,
            height: 44,
            backgroundColor: isOnline ? 'rgba(76, 175, 80, 0.2)' : '#333333',
            borderRadius: 22,
            justifyContent: 'center',
            marginRight: 15,
            borderWidth: 1,
            borderColor: isOnline ? '#4CAF50' : '#555555',
            overflow: 'hidden',
        }}>
            <Text style={{
                position: 'absolute',
                width: '100%',
                textAlign: 'center',
                color: isOnline ? '#4CAF50' : '#AAAAAA',
                fontWeight: 'bold',
                fontSize: 13,
                paddingLeft: isOnline ? 0 : 25,
                paddingRight: isOnline ? 25 : 0,
            }}>
                {loading ? 'Bekleyin...' : (isOnline ? 'Online' : 'Kaydır & Aç')}
            </Text>
            <Animated.View
                {...panResponder.panHandlers}
                style={{
                    height: 40,
                    width: thumbWidth,
                    backgroundColor: isOnline ? '#4CAF50' : '#FFFFFF',
                    borderRadius: 20,
                    position: 'absolute',
                    left: 1,
                    transform: [{ translateX: pan }],
                    alignItems: 'center',
                    justifyContent: 'center',
                    shadowColor: '#000',
                    shadowOffset: { width: 0, height: 2 },
                    shadowOpacity: 0.3,
                    shadowRadius: 3,
                    elevation: 5,
                }}
            >
                <Text style={{ fontSize: 18 }}>{isOnline ? '🚙' : '⭕'}</Text>
            </Animated.View>
        </View>
    );
};

interface DriverDashboardProps {
    onLogout?: () => void;
}

export default function DriverDashboardScreen({ onLogout }: DriverDashboardProps) {
    const [activeTab, setActiveTab] = useState<TabType>('YeniSefer');

    // Yeni Sefer Form State
    const [origin, setOrigin] = useState('');
    const [destination, setDestination] = useState('');
    const [date, setDate] = useState(new Date());
    const [showDatePicker, setShowDatePicker] = useState(false);
    const [selectedHour, setSelectedHour] = useState('12');
    const [selectedMinute, setSelectedMinute] = useState('00');
    const [showHourPicker, setShowHourPicker] = useState(false);
    const [showMinutePicker, setShowMinutePicker] = useState(false);
    const [price, setPrice] = useState('');
    const [vehicle, setVehicle] = useState('Sedan');
    const [seats, setSeats] = useState('3');

    const [loading, setLoading] = useState(false);
    const [trips, setTrips] = useState<any[]>([]);
    const [reservations, setReservations] = useState<any[]>([]);
    const [reviews, setReviews] = useState<any[]>([]);
    const [userData, setUserData] = useState<any>(null);

    // Anlık Sürüş (Uber Mantığı) State'leri
    const [isOnline, setIsOnline] = useState(false);
    const [currentLocation, setCurrentLocation] = useState<Location.LocationObject | null>(null);
    const [locationSubscription, setLocationSubscription] = useState<Location.LocationSubscription | null>(null);
    const [incomingRide, setIncomingRide] = useState<any>(null);
    const [activeInstantRides, setActiveInstantRides] = useState<any[]>([]);
    const [chatTarget, setChatTarget] = useState<ChatContextTarget | null>(null);
    const [approachSimRunning, setApproachSimRunning] = useState(false);
    const [approachProgress, setApproachProgress] = useState(0);

    const isOnlineRef = useRef(false);
    const isAvailableRef = useRef(true);
    const locationSubRef = useRef<Location.LocationSubscription | null>(null);

    // Profil Düzenleme State'leri
    const [isEditingProfile, setIsEditingProfile] = useState(false);
    const [editFullName, setEditFullName] = useState('');
    const [editPhone, setEditPhone] = useState('');
    const [editUsername, setEditUsername] = useState('');
    const [updatingProfile, setUpdatingProfile] = useState(false);

    const cities = CITY_NAMES;
    const hours = Array.from({ length: 24 }, (_, i) => i.toString().padStart(2, '0'));
    const minutes = Array.from({ length: 60 }, (_, i) => i.toString().padStart(2, '0'));

    useEffect(() => {
        const user = auth.currentUser;
        if (!user) return;

        // Kullanıcı verisini çekiyoruz
        const fetchUserData = async () => {
            const userDocSnap = await getDoc(doc(db, 'Users', user.uid));
            if (userDocSnap.exists()) {
                const data = userDocSnap.data();
                setUserData(data);
                setEditFullName(data.fullName || '');
                setEditPhone(data.phone || '');
                setEditUsername(data.username || '');
            }
        };
        fetchUserData();

        const qRes = query(collection(db, 'Reservations'), where('driverId', '==', user.uid));
        const unsubscribeRes = onSnapshot(qRes, (snapshot) => {
            const resData: any[] = [];
            snapshot.forEach((docSnap) => {
                resData.push({ id: docSnap.id, ...docSnap.data() });
            });
            setReservations(resData);
        });

        const qTrips = query(collection(db, 'Trips'), where('driverId', '==', user.uid));
        const unsubscribeTrips = onSnapshot(qTrips, (snapshot) => {
            const tripsData: any[] = [];
            snapshot.forEach((doc) => {
                tripsData.push({ id: doc.id, ...doc.data() });
            });
            // Tarihe göre sırala (en yeni en üstte)
            tripsData.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setTrips(tripsData);
        });

        const qReviews = query(collection(db, 'Reviews'), where('driverId', '==', user.uid));
        const unsubscribeReviews = onSnapshot(qReviews, (snapshot) => {
            const reviewsData: any[] = [];
            snapshot.forEach((docSnap) => {
                reviewsData.push({ id: docSnap.id, ...docSnap.data() });
            });
            // Tarihe göre yeniden eskiye sıralama
            reviewsData.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setReviews(reviewsData);
        });

        // Driver'ın anlık sürüş isteklerini dinle (Talepler sekmesi için)
        const qInstant = query(collection(db, 'InstantRides'), where('driverId', '==', user.uid));
        const unsubscribeInstant = onSnapshot(qInstant, (snapshot) => {
            const instantData: any[] = [];
            snapshot.forEach((docSnap) => {
                instantData.push({ id: docSnap.id, ...docSnap.data() });
            });
            // En yeniler üstte
            instantData.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setActiveInstantRides(instantData);
        });

        // Anlık sürüş isteklerini dinle (Modal için)
        const qInstantRides = query(
            collection(db, 'InstantRides'),
            where('driverId', '==', user.uid),
            where('status', '==', 'pending')
        );
        const unsubscribeInstantRides = onSnapshot(qInstantRides, (snapshot) => {
            if (!snapshot.empty) {
                // Sadece ilk gelen isteği göster (basitlik adına)
                const docSnap = snapshot.docs[0];
                setIncomingRide({ id: docSnap.id, ...docSnap.data() });
            } else {
                setIncomingRide(null);
            }
        });

        // Online durumu değişirse veya component unmount olursa aboneliği temizle
        return () => {
            unsubscribeTrips();
            unsubscribeRes();
            unsubscribeReviews();
            unsubscribeInstant();
            unsubscribeInstantRides();
            if (locationSubRef.current) {
                locationSubRef.current.remove();
                locationSubRef.current = null;
            }
            // Sürücü çıkış yaptığında onu ActiveDrivers'dan sil
            if (isOnlineRef.current) {
                deleteDoc(doc(db, 'ActiveDrivers', user.uid)).catch(console.error);
                isOnlineRef.current = false;
            }
        };
    }, []);

    // Rota ve Ücret Tahmini Effect'i
    useEffect(() => {
        if (origin && destination && vehicle) {
            if (origin === destination) {
                setPrice('');
                return;
            }
            const { distance } = calculateRoute(origin, destination);
            if (distance > 0) {
                const suggestedPrice = calculateSuggestedPrice(distance, vehicle);
                setPrice(suggestedPrice.toString());
            }
        }
    }, [origin, destination, vehicle]);

    useEffect(() => {
        if (vehicle !== 'Minivan' && Number(seats) > 4) {
            setSeats('4');
        }
    }, [vehicle, seats]);

    const activeMapRide = useMemo(
        () => activeInstantRides.find((r) => r.status === 'accepted' || r.status === 'pending'),
        [activeInstantRides]
    );

    const driverPickupWaypoints = useMemo(() => {
        if (
            !currentLocation ||
            !activeMapRide ||
            typeof activeMapRide.passengerLat !== 'number' ||
            typeof activeMapRide.passengerLng !== 'number'
        ) {
            return [];
        }
        return [
            {
                latitude: currentLocation.coords.latitude,
                longitude: currentLocation.coords.longitude,
            },
            {
                latitude: activeMapRide.passengerLat,
                longitude: activeMapRide.passengerLng,
            },
        ];
    }, [currentLocation, activeMapRide]);

    const driverDropoffWaypoints = useMemo(() => {
        if (
            !activeMapRide ||
            typeof activeMapRide.passengerLat !== 'number' ||
            typeof activeMapRide.passengerLng !== 'number' ||
            typeof activeMapRide.destinationLat !== 'number' ||
            typeof activeMapRide.destinationLng !== 'number'
        ) {
            return [];
        }
        return [
            {
                latitude: activeMapRide.passengerLat,
                longitude: activeMapRide.passengerLng,
            },
            {
                latitude: activeMapRide.destinationLat,
                longitude: activeMapRide.destinationLng,
            },
        ];
    }, [activeMapRide]);

    const driverPickupGeometry = useRoadGeometry(
        driverPickupWaypoints,
        activeTab === 'Harita' && driverPickupWaypoints.length >= 2
    );
    const driverDropoffGeometry = useRoadGeometry(
        driverDropoffWaypoints,
        activeTab === 'Harita' && driverDropoffWaypoints.length >= 2
    );

    useEffect(() => {
        if (!approachSimRunning) return;
        const timer = setInterval(() => {
            setApproachProgress((prev) => {
                if (prev >= 1) {
                    setApproachSimRunning(false);
                    return 1;
                }
                return Math.min(1, prev + 0.05);
            });
        }, 450);
        return () => clearInterval(timer);
    }, [approachSimRunning]);

    const driverApproachState = useMemo(
        () => interpolateAlongPolyline(driverPickupGeometry.coordinates, approachProgress),
        [driverPickupGeometry.coordinates, approachProgress]
    );

    // Online/Offline Durumunu Değiştirme
    const toggleOnlineStatus = async () => {
        const user = auth.currentUser;
        if (!user) return;

        if (isOnline) {
            // Offline ol
            if (locationSubRef.current) {
                locationSubRef.current.remove();
                locationSubRef.current = null;
            }
            if (locationSubscription) {
                locationSubscription.remove();
                setLocationSubscription(null);
            }
            try {
                await deleteDoc(doc(db, 'ActiveDrivers', user.uid));
            } catch (err) {
                console.error("Offline olurken hata:", err);
            }
            isOnlineRef.current = false;
            isAvailableRef.current = true;
            setIsOnline(false);
            setCurrentLocation(null);
            Alert.alert("Bilgi", "Artık çevrimdışısınız. Anlık sürüş istekleri almayacaksınız.");
        } else {
            // Online ol - Konum izni al
            const { status } = await Location.requestForegroundPermissionsAsync();
            if (status !== 'granted') {
                Alert.alert('Hata', 'Konum izni reddedildi. Online olmak için konum izni gereklidir.');
                return;
            }

            setLoading(true);
            try {
                // İlk konumu al
                const location = await Location.getCurrentPositionAsync({});
                setCurrentLocation(location);

                const hasAcceptedRide = activeInstantRides.some(r => r.status === 'accepted');
                isAvailableRef.current = !hasAcceptedRide;

                // Veritabanına yaz
                await setDoc(doc(db, 'ActiveDrivers', user.uid), {
                    driverId: user.uid,
                    fullName: userData?.fullName || 'Bilinmiyor',
                    rating: userData?.rating || 5.0,
                    vehicleType: vehicle,
                    latitude: location.coords.latitude,
                    longitude: location.coords.longitude,
                    isAvailable: isAvailableRef.current,
                    updatedAt: new Date().toISOString()
                });

                // Konum değiştikçe güncellemek için abone ol
                const sub = await Location.watchPositionAsync(
                    {
                        accuracy: Location.Accuracy.High,
                        distanceInterval: 50, // 50 metrede bir güncelle
                        timeInterval: 10000, // veya 10 saniyede bir
                    },
                    (newLocation) => {
                        setCurrentLocation(newLocation);
                        setDoc(doc(db, 'ActiveDrivers', user.uid), {
                            driverId: user.uid,
                            fullName: userData?.fullName || 'Bilinmiyor',
                            rating: userData?.rating || 5.0,
                            vehicleType: vehicle,
                            latitude: newLocation.coords.latitude,
                            longitude: newLocation.coords.longitude,
                            isAvailable: isAvailableRef.current,
                            updatedAt: new Date().toISOString()
                        }, { merge: true }).catch(console.error);
                    }
                );

                locationSubRef.current = sub;
                isOnlineRef.current = true;
                setLocationSubscription(sub);
                setIsOnline(true);
                Alert.alert("Başarılı", "Artık çevrimiçisiniz! Haritadaki yolcular sizi görebilir.");
            } catch (err) {
                console.error("Online olurken hata:", err);
                Alert.alert("Hata", "Konum alınamadı. Lütfen gps'inizin açık olduğundan emin olun.");
            } finally {
                setLoading(false);
            }
        }
    };

    const acceptInstantRideById = async (rideId: string) => {
        try {
            await updateDoc(doc(db, 'InstantRides', rideId), {
                status: 'accepted',
                updatedAt: new Date().toISOString()
            });
            isAvailableRef.current = false;
            if (incomingRide?.id === rideId) {
                setIncomingRide(null);
            }
            const user = auth.currentUser;
            if (user && isOnlineRef.current) {
                await updateDoc(doc(db, 'ActiveDrivers', user.uid), {
                    isAvailable: false,
                    updatedAt: new Date().toISOString()
                });
            }
            Alert.alert("Başarılı", "Yolcuya gidiyorsunuz! Lütfen iletişime geçin.");
        } catch (error) {
            console.error("Yolculuk kabul edilirken hata:", error);
            Alert.alert("Hata", "Yolculuk kabul edilemedi.");
        }
    };

    const settleRidePaymentToLedger = async (
        passengerId: string | undefined,
        amountTL: number,
        passengerTitle: string,
        driverTitle: string
    ) => {
        if (!amountTL || isNaN(amountTL) || amountTL <= 0) return;
        const driverUser = auth.currentUser;
        const nowIso = new Date().toISOString();

        try {
            if (passengerId) {
                const paxRef = doc(db, 'Users', passengerId);
                const paxSnap = await getDoc(paxRef);
                if (paxSnap.exists()) {
                    const paxBalance = Number(paxSnap.data().walletBalance ?? 0);
                    const paidFromWallet = paxBalance >= amountTL;
                    if (paidFromWallet) {
                        await updateDoc(paxRef, {
                            walletBalance: paxBalance - amountTL,
                        });
                    }
                    await addDoc(collection(db, 'WalletTransactions'), {
                        userId: passengerId,
                        type: 'debit',
                        title: paidFromWallet
                            ? passengerTitle
                            : `${passengerTitle} (Araçta Ödeme)`,
                        amount: amountTL,
                        createdAt: nowIso,
                    });
                }
            }

            if (driverUser) {
                const drvRef = doc(db, 'Users', driverUser.uid);
                const drvSnap = await getDoc(drvRef);
                if (drvSnap.exists()) {
                    const drvBalance = Number(drvSnap.data().walletBalance ?? 0);
                    await updateDoc(drvRef, {
                        walletBalance: drvBalance + amountTL,
                    });
                }
                await addDoc(collection(db, 'WalletTransactions'), {
                    userId: driverUser.uid,
                    type: 'credit',
                    title: driverTitle,
                    amount: amountTL,
                    createdAt: nowIso,
                });
            }
        } catch (ledgerErr) {
            console.error('Cüzdan mahsuplaşma uyarısı:', ledgerErr);
        }
    };

    const completeInstantRideById = async (rideId: string) => {
        try {
            const rideRef = doc(db, 'InstantRides', rideId);
            const rideSnap = await getDoc(rideRef);
            const rideData = rideSnap.exists() ? rideSnap.data() : null;

            await updateDoc(rideRef, {
                status: 'completed',
                updatedAt: new Date().toISOString()
            });
            isAvailableRef.current = true;
            const user = auth.currentUser;
            if (user && isOnlineRef.current) {
                await updateDoc(doc(db, 'ActiveDrivers', user.uid), {
                    isAvailable: true,
                    updatedAt: new Date().toISOString()
                });
            }

            if (rideData) {
                const amount = parseFloat(rideData.price || '0');
                await settleRidePaymentToLedger(
                    rideData.passengerId,
                    amount,
                    `Anlık Sürüş: ${rideData.origin} ➔ ${rideData.destination}`,
                    `Anlık Sürüş Geliri: ${rideData.destination}`
                );
            }

            Alert.alert("Başarılı", "Sürüş tamamlandı ve kazancınıza işlendi!");
        } catch (error) {
            console.error("Yolculuk tamamlanırken hata:", error);
            Alert.alert("Hata", "Sürüş durumu güncellenemedi.");
        }
    };

    const handleAcceptInstantRide = async () => {
        if (!incomingRide) return;
        await acceptInstantRideById(incomingRide.id);
    };

    const handleRejectInstantRide = async () => {
        if (!incomingRide) return;
        try {
            await updateDoc(doc(db, 'InstantRides', incomingRide.id), {
                status: 'rejected',
                updatedAt: new Date().toISOString()
            });
            setIncomingRide(null); // Modalı kapat
        } catch (error) {
            console.error("Yolculuk reddedilirken hata:", error);
        }
    };

    const handleUpdateProfile = async () => {
        const user = auth.currentUser;
        if (!user) return;

        setUpdatingProfile(true);
        try {
            await updateDoc(doc(db, 'Users', user.uid), {
                fullName: editFullName,
                phone: editPhone,
                username: editUsername,
            });
            setUserData((prev: any) => ({
                ...prev,
                fullName: editFullName,
                phone: editPhone,
                username: editUsername,
            }));
            setIsEditingProfile(false);
            Alert.alert('Başarılı', 'Profil bilgileriniz güncellendi.');
        } catch (error: any) {
            console.error("Profil güncelleme hatası:", error);
            Alert.alert('Hata', 'Profil güncellenirken bir hata oluştu: ' + error.message);
        } finally {
            setUpdatingProfile(false);
        }
    };

    const handleCreateTrip = async () => {
        if (!origin || !destination || !price) {
            Alert.alert('Eksik Bilgi', 'Lütfen kalkış, varış ve ücret alanlarını doldurun.');
            return;
        }

        if (origin === destination) {
            Alert.alert('Geçersiz Güzergâh', 'Kalkış ve varış şehri aynı olamaz.');
            return;
        }

        const numericPrice = Number(price);
        const numericSeats = Number(seats);
        if (isNaN(numericPrice) || numericPrice <= 0) {
            Alert.alert('Geçersiz Ücret', 'Lütfen geçerli bir kişi başı ücret girin.');
            return;
        }

        const { distance, path } = calculateRoute(origin, destination);
        if (distance <= 0 || path.length < 2) {
            Alert.alert('Rota Bulunamadı', 'Seçilen şehirler arasında geçerli bir bağlantı bulunamadı.');
            return;
        }

        setLoading(true);
        try {
            const user = auth.currentUser;
            if (!user) {
                Alert.alert('Hata', 'Kullanıcı girişi bulunamadı.');
                return;
            }

            const formattedDate = `${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1).toString().padStart(2, '0')}/${date.getFullYear()}`;

            await addDoc(collection(db, 'Trips'), {
                driverId: user.uid,
                driverName: userData?.fullName || 'Sürücü',
                origin,
                destination,
                route: path,
                distance,
                date: formattedDate,
                time: `${selectedHour}:${selectedMinute}`,
                price: numericPrice,
                vehicleType: vehicle,
                totalSeats: numericSeats,
                availableSeats: numericSeats,
                status: 'Aktif',
                createdAt: new Date().toISOString()
            });

            Alert.alert('Başarılı', 'Seferiniz başarıyla oluşturuldu!');
            setOrigin('');
            setDestination('');
            setDate(new Date());
            setSelectedHour('12');
            setSelectedMinute('00');
            setPrice('');
            setSeats('3');
            setActiveTab('Seferlerim');
        } catch (error: any) {
            console.error("Sefer oluşturma hatası:", error);
            Alert.alert('Hata', 'Sefer oluşturulurken bir hata oluştu: ' + error.message);
        } finally {
            setLoading(false);
        }
    };

    // Sekmelerin Render Fonksiyonları
    const handleAcceptReservation = async (req: any) => {
        try {
            const tripRef = doc(db, 'Trips', req.tripId);
            const tripSnap = await getDoc(tripRef);
            if (!tripSnap.exists()) {
                Alert.alert('Hata', 'İlgili sefer kaydı bulunamadı.');
                return;
            }
            const tripData = tripSnap.data();
            const currentAvailable = tripData.availableSeats ?? 3;
            if (currentAvailable <= 0) {
                Alert.alert('Koltuk Dolu', 'Bu seferde boş koltuk kalmadığı için yeni yolcu onaylanamaz.');
                return;
            }

            await updateDoc(doc(db, 'Reservations', req.id), {
                status: 'Onaylandı'
            });
            await updateDoc(tripRef, {
                availableSeats: currentAvailable - 1
            });

            const ticketAmount = Number(req.tripInfo?.price || 0);
            const routeTitle = `${req.tripInfo?.origin || tripData.origin} ➔ ${req.tripInfo?.destination || tripData.destination}`;
            await settleRidePaymentToLedger(
                req.passengerId,
                ticketAmount,
                `Bilet Ödemesi: ${routeTitle}`,
                `Sefer Bilet Geliri: ${routeTitle}`
            );

            Alert.alert('Bilgi', `Rezervasyon onaylandı ve kazanca eklendi. Kalan boş koltuk: ${currentAvailable - 1}`);
        } catch (error: any) {
            Alert.alert('Hata', 'Onaylama işlemi başarısız: ' + error.message);
        }
    };

    const handleRejectReservation = async (reservationId: string) => {
        try {
            await updateDoc(doc(db, 'Reservations', reservationId), {
                status: 'Reddedildi'
            });
            Alert.alert('Bilgi', 'Rezervasyon talebi reddedildi.');
        } catch (error: any) {
            Alert.alert('Hata', 'Reddetme işlemi başarısız: ' + error.message);
        }
    };

    const renderYeniSefer = () => (
        <KeyboardAvoidingView
            style={{ flex: 1 }}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            keyboardVerticalOffset={Platform.OS === 'ios' ? 100 : 0}
        >
            <ScrollView
                contentContainerStyle={[styles.scrollContent, { paddingBottom: 100 }]}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
            >
                <Text style={styles.sectionTitle}>🗺️ Yeni Sefer Oluştur</Text>

                <View style={styles.card}>
                    <Text style={styles.label}>Nereden</Text>
                    <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={true} style={styles.verticalCityScroll}>
                        {cities.map((city) => (
                            <TouchableOpacity
                                key={`origin-${city}`}
                                style={[styles.cityRow, origin === city && styles.activeCityRow]}
                                onPress={() => setOrigin(city)}
                                activeOpacity={0.7}
                            >
                                <Text style={[styles.cityRowText, origin === city && styles.activeCityRowText]}>{city}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>

                    <Text style={styles.label}>Nereye</Text>
                    <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={true} style={styles.verticalCityScroll}>
                        {cities.map((city) => (
                            <TouchableOpacity
                                key={`dest-${city}`}
                                style={[styles.cityRow, destination === city && styles.activeCityRow]}
                                onPress={() => setDestination(city)}
                                activeOpacity={0.7}
                            >
                                <Text style={[styles.cityRowText, destination === city && styles.activeCityRowText]}>{city}</Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>

                    <Text style={styles.label}>Tarih</Text>
                    <TouchableOpacity
                        style={styles.input}
                        onPress={() => setShowDatePicker(true)}
                        activeOpacity={0.8}
                    >
                        <Text style={{ color: '#FFFFFF', fontSize: 16 }}>
                            {`${date.getDate().toString().padStart(2, '0')}/${(date.getMonth() + 1).toString().padStart(2, '0')}/${date.getFullYear()}`}
                        </Text>
                    </TouchableOpacity>
                    {showDatePicker && (
                        <DateTimePicker
                            value={date}
                            mode="date"
                            display="default"
                            onChange={(event, selectedDate) => {
                                setShowDatePicker(false);
                                if (selectedDate) setDate(selectedDate);
                            }}
                        />
                    )}

                    <Text style={styles.label}>Kalkış Saati</Text>
                    <View style={styles.row}>
                        <View style={[styles.flex1, { marginRight: 8 }]}>
                            <TouchableOpacity
                                style={styles.input}
                                onPress={() => { setShowHourPicker(!showHourPicker); setShowMinutePicker(false); setShowDatePicker(false); }}
                                activeOpacity={0.8}
                            >
                                <Text style={{ color: '#FFFFFF', fontSize: 16 }}>{selectedHour} (Saat)</Text>
                            </TouchableOpacity>
                            {showHourPicker && (
                                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={true} style={styles.verticalTimeScroll}>
                                    {hours.map((h) => (
                                        <TouchableOpacity
                                            key={`hour-${h}`}
                                            style={[styles.timeRow, selectedHour === h && styles.activeTimeRow]}
                                            onPress={() => {
                                                setSelectedHour(h);
                                                setShowHourPicker(false);
                                            }}
                                            activeOpacity={0.7}
                                        >
                                            <Text style={[styles.timeRowText, selectedHour === h && styles.activeTimeRowText]}>{h}</Text>
                                        </TouchableOpacity>
                                    ))}
                                </ScrollView>
                            )}
                        </View>
                        <View style={[styles.flex1, { marginLeft: 8 }]}>
                            <TouchableOpacity
                                style={styles.input}
                                onPress={() => { setShowMinutePicker(!showMinutePicker); setShowHourPicker(false); setShowDatePicker(false); }}
                                activeOpacity={0.8}
                            >
                                <Text style={{ color: '#FFFFFF', fontSize: 16 }}>{selectedMinute} (Dakika)</Text>
                            </TouchableOpacity>
                            {showMinutePicker && (
                                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={true} style={styles.verticalTimeScroll}>
                                    {minutes.map((m) => (
                                        <TouchableOpacity
                                            key={`minute-${m}`}
                                            style={[styles.timeRow, selectedMinute === m && styles.activeTimeRow]}
                                            onPress={() => {
                                                setSelectedMinute(m);
                                                setShowMinutePicker(false);
                                            }}
                                            activeOpacity={0.7}
                                        >
                                            <Text style={[styles.timeRowText, selectedMinute === m && styles.activeTimeRowText]}>{m}</Text>
                                        </TouchableOpacity>
                                    ))}
                                </ScrollView>
                            )}
                        </View>
                    </View>

                    <Text style={styles.label}>Kişi Başı Ücret (TL)</Text>
                    <TextInput
                        style={styles.input}
                        placeholder="Örn: 500"
                        placeholderTextColor="#AAAAAA"
                        keyboardType="numeric"
                        value={price}
                        onChangeText={setPrice}
                    />

                    <AStarComparisonCard origin={origin} destination={destination} />

                    <Text style={styles.label}>Araç Tipi</Text>
                    <View style={styles.vehicleButtons}>
                        {['Sedan', 'SUV', 'Minivan'].map((type) => (
                            <TouchableOpacity
                                key={type}
                                style={[styles.vehicleButton, vehicle === type && styles.activeVehicleButton]}
                                onPress={() => setVehicle(type)}
                            >
                                <Text style={[styles.vehicleText, vehicle === type && styles.activeVehicleText]}>
                                    {type}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    <Text style={styles.label}>Paylaşılacak Boş Koltuk Sayısı</Text>
                    <View style={styles.vehicleButtons}>
                        {(vehicle === 'Minivan' ? ['1', '2', '3', '4', '5', '6'] : ['1', '2', '3', '4']).map((seatCount) => (
                            <TouchableOpacity
                                key={`seat-${seatCount}`}
                                style={[styles.vehicleButton, seats === seatCount && styles.activeVehicleButton]}
                                onPress={() => setSeats(seatCount)}
                            >
                                <Text style={[styles.vehicleText, seats === seatCount && styles.activeVehicleText]}>
                                    {seatCount}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    <TouchableOpacity
                        style={styles.primaryButton}
                        onPress={handleCreateTrip}
                        activeOpacity={0.8}
                        disabled={loading}
                    >
                        {loading ? (
                            <ActivityIndicator color="#FFFFFF" />
                        ) : (
                            <Text style={styles.primaryButtonText}>Seferi Kaydet 🚗</Text>
                        )}
                    </TouchableOpacity>
                </View>
            </ScrollView>
        </KeyboardAvoidingView>
    );

    const renderSeferlerim = () => (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionTitle}>📂 Aktif Seferlerim & Talepler</Text>

            {trips.length === 0 ? (
                <Text style={{ color: '#AAAAAA' }}>Henüz kayıtlı bir seferiniz yok.</Text>
            ) : (
                trips.map((trip: any) => (
                    <View key={trip.id} style={styles.card}>
                        <View style={styles.cardHeader}>
                            <Text style={styles.tripRoute}>{trip.origin} ➔ {trip.destination}</Text>
                            <Text style={[styles.tripStatus, trip.status === 'İptal Edildi' && { backgroundColor: 'transparent', color: '#F44336' }]}>
                                {trip.status}
                            </Text>
                        </View>
                        <Text style={styles.tripDetail}>📅 {trip.date} - 🕒 {trip.time}</Text>
                        <Text style={styles.tripDetail}>💵 {trip.price} TL (Kişi Başı) • 💺 Boş Koltuk: {trip.availableSeats ?? 3}/{trip.totalSeats ?? 3}</Text>
                        {Array.isArray(trip.route) && trip.route.length > 2 && (
                            <Text style={styles.tripDetail}>🛣️ Rota: {trip.route.join(' ➔ ')} ({trip.distance} km)</Text>
                        )}

                        {/* Rezervasyon talepleri */}
                        {(() => {
                            const tripReservations = reservations.filter(r => r.tripId === trip.id && (r.status === 'Bekliyor' || r.status === 'Onaylandı'));
                            if (tripReservations.length === 0) return null;

                            return (
                                <>
                                    <View style={styles.divider} />
                                    <Text style={styles.subTitle}>Rezervasyonlar ({tripReservations.length})</Text>
                                    {tripReservations.map(req => (
                                        <View key={req.id} style={styles.requestItem}>
                                            <View style={{ flex: 1, marginRight: 8 }}>
                                                <Text style={styles.requestName}>
                                                    {req.passengerName || `Yolcu ID: ${req.passengerId.substring(0, 5)}...`}
                                                </Text>
                                                {req.tripInfo?.origin && req.tripInfo?.destination && (
                                                    <Text style={styles.requestDetail}>
                                                        📍 {req.tripInfo.origin} ➔ {req.tripInfo.destination} (₺{req.tripInfo.price})
                                                    </Text>
                                                )}
                                                <Text style={[styles.requestDetail, {
                                                    color: req.status === 'Onaylandı' ? '#4CAF50' : '#FF9800',
                                                    fontWeight: 'bold'
                                                }]}>
                                                    Durum: {req.status}
                                                </Text>
                                            </View>
                                            <View style={styles.actionButtons}>
                                                <TouchableOpacity
                                                    style={[
                                                        styles.acceptButton,
                                                        {
                                                            backgroundColor: '#1E88E5',
                                                            marginRight: req.status === 'Bekliyor' ? 8 : 0,
                                                        },
                                                    ]}
                                                    onPress={() =>
                                                        setChatTarget({
                                                            channelId: `res_${req.id}`,
                                                            title: `${req.tripInfo?.origin || trip.origin} ➔ ${req.tripInfo?.destination || trip.destination}`,
                                                            peerName: req.passengerName || 'Yolcu',
                                                            currentUserRole: 'driver',
                                                            currentUserName: userData?.fullName || 'Sürücü',
                                                        })
                                                    }
                                                >
                                                    <Text style={{ fontSize: 15 }}>💬</Text>
                                                </TouchableOpacity>
                                                {req.status === 'Bekliyor' && (
                                                    <>
                                                        <TouchableOpacity style={styles.acceptButton} onPress={() => handleAcceptReservation(req)}>
                                                            <Text style={styles.actionButtonText}>✓</Text>
                                                        </TouchableOpacity>
                                                        <TouchableOpacity style={styles.rejectButton} onPress={() => handleRejectReservation(req.id)}>
                                                            <Text style={styles.actionButtonText}>✕</Text>
                                                        </TouchableOpacity>
                                                    </>
                                                )}
                                            </View>
                                        </View>
                                    ))}
                                </>
                            );
                        })()}

                        {trip.status === 'Aktif' && (
                            <View style={{ gap: 10 }}>
                                <TouchableOpacity
                                    style={[styles.primaryButton, { backgroundColor: '#4CAF50', marginBottom: 0 }]}
                                    activeOpacity={0.8}
                                    onPress={async () => {
                                        Alert.alert(
                                            "Seferi Tamamla",
                                            "Bu seferi tamamlandı olarak işaretlemek istediğinize emin misiniz? (Yolculara değerlendirme bildirimi gidecektir)",
                                            [
                                                { text: "Vazgeç", style: "cancel" },
                                                {
                                                    text: "Evet, Tamamla", onPress: async () => {
                                                        try {
                                                            await updateDoc(doc(db, 'Trips', trip.id), { status: 'Tamamlandı' });
                                                            Alert.alert('Bilgi', 'Sefer başarıyla tamamlandı!');
                                                        } catch (error: any) {
                                                            Alert.alert('Hata', 'Sefer güncellenemedi: ' + error.message);
                                                        }
                                                    }
                                                }
                                            ]
                                        );
                                    }}
                                >
                                    <Text style={styles.primaryButtonText}>Seferi Tamamla</Text>
                                </TouchableOpacity>

                                <TouchableOpacity
                                    style={styles.dangerButton}
                                    activeOpacity={0.8}
                                    onPress={async () => {
                                        Alert.alert(
                                            "Emin misiniz?",
                                            "Bu seferi iptal etmek istediğinize emin misiniz?",
                                            [
                                                { text: "Vazgeç", style: "cancel" },
                                                {
                                                    text: "Evet, İptal Et", style: "destructive", onPress: async () => {
                                                        await updateDoc(doc(db, 'Trips', trip.id), { status: 'İptal Edildi' });
                                                        Alert.alert('Bilgi', 'Seferiniz iptal edildi.');
                                                    }
                                                }
                                            ]
                                        );
                                    }}
                                >
                                    <Text style={styles.dangerButtonText}>Seferi İptal Et</Text>
                                </TouchableOpacity>
                            </View>
                        )}
                    </View>
                ))
            )}
        </ScrollView>
    );

    const renderTalepler = () => (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionTitle}>🔔 Anlık Sürüş Talepleri</Text>

            {activeInstantRides.length === 0 ? (
                <Text style={{ color: '#AAAAAA' }}>Şu anda bekleyen veya aktif bir talebiniz yok.</Text>
            ) : (
                activeInstantRides.map((ride: any) => (
                    <View key={ride.id} style={styles.card}>
                        <View style={styles.cardHeader}>
                            <Text style={styles.tripRoute}>Yolcu: {ride.passengerName}</Text>
                            <Text style={[styles.tripStatus, ride.status === 'rejected' && { backgroundColor: 'transparent', color: '#F44336' }]}>
                                {ride.status === 'pending' ? 'Bekliyor' :
                                    ride.status === 'accepted' ? 'Kabul Edildi' :
                                        ride.status === 'completed' ? 'Tamamlandı' : 'İptal/Red'}
                            </Text>
                        </View>
                        <Text style={styles.tripDetail}>📍 {ride.origin} ➔ {ride.destination}</Text>
                        <Text style={styles.tripDetail}>💵 {ride.price} TL</Text>
                        <Text style={styles.tripDetail}>📅 {new Date(ride.createdAt).toLocaleString('tr-TR')}</Text>

                        {(ride.status === 'pending' || ride.status === 'accepted') && (
                            <TouchableOpacity
                                style={{
                                    marginTop: 12,
                                    paddingVertical: 9,
                                    borderRadius: 10,
                                    backgroundColor: 'rgba(30, 136, 229, 0.16)',
                                    borderWidth: 1,
                                    borderColor: '#42A5F5',
                                    alignItems: 'center',
                                }}
                                onPress={() =>
                                    setChatTarget({
                                        channelId: `instant_${ride.id}`,
                                        title: `${ride.origin} ➔ ${ride.destination}`,
                                        peerName: ride.passengerName || 'Yolcu',
                                        currentUserRole: 'driver',
                                        currentUserName: userData?.fullName || 'Sürücü',
                                    })
                                }
                            >
                                <Text style={{ color: '#64B5F6', fontWeight: 'bold', fontSize: 13 }}>
                                    💬 Yolcuyla Canlı Mesajlaş
                                </Text>
                            </TouchableOpacity>
                        )}

                        {ride.status === 'pending' && (
                            <View style={[styles.row, { marginTop: 15, gap: 10 }]}>
                                <TouchableOpacity
                                    style={[styles.dangerButtonOutline, { flex: 1, paddingVertical: 10 }]}
                                    onPress={async () => {
                                        await updateDoc(doc(db, 'InstantRides', ride.id), {
                                            status: 'rejected',
                                            updatedAt: new Date().toISOString()
                                        });
                                    }}
                                >
                                    <Text style={styles.dangerButtonText}>Reddet</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[styles.primaryButton, { flex: 1, marginTop: 0, paddingVertical: 10 }]}
                                    onPress={() => acceptInstantRideById(ride.id)}
                                >
                                    <Text style={styles.primaryButtonText}>Kabul Et</Text>
                                </TouchableOpacity>
                            </View>
                        )}
                        {ride.status === 'accepted' && (
                            <TouchableOpacity
                                style={[styles.primaryButton, { backgroundColor: '#4CAF50', marginTop: 15 }]}
                                onPress={() => completeInstantRideById(ride.id)}
                            >
                                <Text style={styles.primaryButtonText}>Sürüşü Tamamla</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                ))
            )}
        </ScrollView>
    );

    const renderHarita = () => {
        const activeRide = activeMapRide;
        const remainingEtaMin = Math.max(
            1,
            Math.round((driverApproachState.remainingKm / 34) * 60)
        );

        return (
            <View style={{ flex: 1 }}>
                {currentLocation ? (
                    <MapView
                        style={{ flex: 1 }}
                        initialRegion={{
                            latitude: currentLocation.coords.latitude,
                            longitude: currentLocation.coords.longitude,
                            latitudeDelta: 0.05,
                            longitudeDelta: 0.05,
                        }}
                        showsUserLocation={true}
                    >
                        {/* Sürücü -> Yolcu OSRM gerçek karayolu erişim Polyline çizgisi */}
                        {activeRide && driverPickupGeometry.coordinates.length >= 2 && (
                            <>
                                <Polyline
                                    coordinates={
                                        approachProgress > 0 &&
                                        driverApproachState.remainingCoordinates.length >= 2
                                            ? driverApproachState.remainingCoordinates
                                            : driverPickupGeometry.coordinates
                                    }
                                    strokeColor="#00E676"
                                    strokeWidth={4.5}
                                />
                                {approachProgress > 0 && (
                                    <Marker
                                        coordinate={driverApproachState.position}
                                        title="Yaklaşan Sürücü Aracı"
                                        description={`Kalan Mesafe: ${driverApproachState.remainingKm} km`}
                                    >
                                        <Text style={{ fontSize: 28 }}>🚙</Text>
                                    </Marker>
                                )}
                                {driverDropoffGeometry.coordinates.length >= 2 &&
                                    typeof activeRide.destinationLat === 'number' &&
                                    typeof activeRide.destinationLng === 'number' && (
                                        <>
                                            <Polyline
                                                coordinates={driverDropoffGeometry.coordinates}
                                                strokeColor="#FF9800"
                                                strokeWidth={3.5}
                                                lineDashPattern={[8, 5]}
                                            />
                                            <Marker
                                                coordinate={{
                                                    latitude: activeRide.destinationLat,
                                                    longitude: activeRide.destinationLng,
                                                }}
                                                title={activeRide.destination}
                                                description="Varış Hedefi"
                                            >
                                                <Text style={{ fontSize: 26 }}>🏁</Text>
                                            </Marker>
                                        </>
                                    )}
                                <Marker
                                    coordinate={{
                                        latitude: activeRide.passengerLat,
                                        longitude: activeRide.passengerLng,
                                    }}
                                    title={activeRide.passengerName}
                                    description="Yolcu Biniş Konumu"
                                >
                                    <Text style={{ fontSize: 30 }}>🚶</Text>
                                </Marker>
                            </>
                        )}
                    </MapView>
                ) : (
                    <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
                        <ActivityIndicator size="large" color="#FF9800" />
                        <Text style={{ color: '#FFF', marginTop: 10 }}>Konum Bekleniyor...</Text>
                        {!isOnline && (
                            <Text style={{ color: '#AAAAAA', marginTop: 5 }}>Toplayabilmek için Online olmalısınız.</Text>
                        )}
                    </View>
                )}

                {/* Sürücü Harita Bilgi Kutusu + OSRM & Canlı Mesajlaşma / Simülasyon */}
                {activeRide && (
                    <View style={styles.mapActionOverlay}>
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                            <Text style={{ color: '#FF9800', fontSize: 16, fontWeight: 'bold' }}>
                                {activeRide.status === 'pending' ? 'Yeni Çağrı!' : 'Yolcuya Gidiliyor'}
                            </Text>
                            <Text style={{ color: '#00E676', fontSize: 12, fontWeight: 'bold' }}>
                                {approachProgress >= 1
                                    ? '📍 Konumda!'
                                    : `~${remainingEtaMin} dk (${driverApproachState.remainingKm} km)`}
                            </Text>
                        </View>
                        <Text style={{ color: '#FFF', fontWeight: 'bold' }}>Yolcu: {activeRide.passengerName}</Text>
                        <Text style={{ color: '#AAAAAA', marginBottom: 10 }}>
                            Hedef: {activeRide.destination} •{' '}
                            {driverPickupGeometry.source === 'osrm' ? 'OSRM Sokak Ağı' : 'Koridor'}
                        </Text>

                        <View style={{ flexDirection: 'row', gap: 8 }}>
                            <TouchableOpacity
                                style={{
                                    flex: 1,
                                    paddingVertical: 9,
                                    borderRadius: 10,
                                    backgroundColor: 'rgba(30, 136, 229, 0.2)',
                                    borderWidth: 1,
                                    borderColor: '#42A5F5',
                                    alignItems: 'center',
                                }}
                                onPress={() =>
                                    setChatTarget({
                                        channelId: `instant_${activeRide.id}`,
                                        title: `${activeRide.origin} ➔ ${activeRide.destination}`,
                                        peerName: activeRide.passengerName || 'Yolcu',
                                        currentUserRole: 'driver',
                                        currentUserName: userData?.fullName || 'Sürücü',
                                    })
                                }
                            >
                                <Text style={{ color: '#64B5F6', fontWeight: 'bold', fontSize: 12 }}>
                                    💬 Yolcuyla Sohbet
                                </Text>
                            </TouchableOpacity>

                            {driverPickupGeometry.coordinates.length >= 2 && (
                                <TouchableOpacity
                                    style={{
                                        flex: 1,
                                        paddingVertical: 9,
                                        borderRadius: 10,
                                        backgroundColor: 'rgba(0, 230, 118, 0.16)',
                                        borderWidth: 1,
                                        borderColor: '#00E676',
                                        alignItems: 'center',
                                    }}
                                    onPress={() => {
                                        if (!approachSimRunning && approachProgress >= 1) {
                                            setApproachProgress(0);
                                        }
                                        setApproachSimRunning((prev) => !prev);
                                    }}
                                >
                                    <Text style={{ color: '#00E676', fontWeight: 'bold', fontSize: 12 }}>
                                        {approachSimRunning ? '⏸ Durdur' : '▶ Yaklaşım Sim.'}
                                    </Text>
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>
                )}
            </View>
        );
    };

    const renderKazanc = () => {
        const approvedReservations = reservations.filter(r => r.status === 'Onaylandı');
        const completedInstantRides = activeInstantRides.filter(r => r.status === 'completed');

        const intercityEarnings = approvedReservations.reduce((sum, req) => {
            const tempPrice = parseFloat(req.tripInfo?.price || '0');
            return sum + (isNaN(tempPrice) ? 0 : tempPrice);
        }, 0);

        const instantEarnings = completedInstantRides.reduce((sum, ride) => {
            const tempPrice = parseFloat(ride.price || '0');
            return sum + (isNaN(tempPrice) ? 0 : tempPrice);
        }, 0);

        const totalEarnings = intercityEarnings + instantEarnings;

        const combinedLedger = [
            ...approvedReservations.map((req) => ({
                id: `res-${req.id}`,
                badge: 'Şehirler Arası',
                title: `${req.tripInfo?.origin} ➔ ${req.tripInfo?.destination}`,
                amount: parseFloat(req.tripInfo?.price || '0') || 0,
                createdAt: req.createdAt || '',
            })),
            ...completedInstantRides.map((ride) => ({
                id: `inst-${ride.id}`,
                badge: 'Anlık Sürüş',
                title: `${ride.origin || 'Konum'} ➔ ${ride.destination}`,
                amount: parseFloat(ride.price || '0') || 0,
                createdAt: ride.updatedAt || ride.createdAt || '',
            })),
        ].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

        return (
            <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
                <Text style={styles.sectionTitle}>💰 Kazanç Raporu</Text>

                <View style={[styles.earningCard, { backgroundColor: '#FF9800', marginBottom: 14, width: '100%' }]}>
                    <Text style={styles.earningLabel}>Toplam Brüt Kazanç (Sefer + Anlık Sürüş)</Text>
                    <Text style={[styles.earningValue, { fontSize: 30 }]}>
                        ₺ {totalEarnings.toLocaleString('tr-TR')}
                    </Text>
                </View>

                <View style={styles.earningsGrid}>
                    <View style={[styles.earningCard, { backgroundColor: '#263238' }]}>
                        <Text style={styles.earningLabel}>Onaylı Sefer Bileti</Text>
                        <Text style={styles.earningValue}>
                            {approvedReservations.length} (₺{intercityEarnings.toLocaleString('tr-TR')})
                        </Text>
                    </View>
                    <View style={[styles.earningCard, { backgroundColor: '#1B2E20' }]}>
                        <Text style={styles.earningLabel}>Anlık Sürüş</Text>
                        <Text style={styles.earningValue}>
                            {completedInstantRides.length} (₺{instantEarnings.toLocaleString('tr-TR')})
                        </Text>
                    </View>
                </View>

                <View style={styles.card}>
                    <Text style={styles.subTitle}>Tüm Kazanç Hareketleri ({combinedLedger.length})</Text>
                    {combinedLedger.length === 0 ? (
                        <Text style={{ color: '#AAAAAA' }}>Henüz onaylanmış bilet veya tamamlanmış anlık sürüşünüz yok.</Text>
                    ) : (
                        combinedLedger.map((item) => (
                            <View key={item.id} style={styles.historyItem}>
                                <View style={{ flex: 1, marginRight: 10 }}>
                                    <Text style={styles.historyRoute}>{item.title}</Text>
                                    <Text style={{ color: '#9E9E9E', fontSize: 11, marginTop: 2 }}>
                                        [{item.badge}] {item.createdAt ? new Date(item.createdAt).toLocaleDateString('tr-TR') : ''}
                                    </Text>
                                </View>
                                <Text style={styles.historyAmount}>+ ₺{item.amount.toLocaleString('tr-TR')}</Text>
                            </View>
                        ))
                    )}
                </View>
            </ScrollView>
        );
    };

    const renderProfil = () => (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionTitle}>👤 Sürücü Profili</Text>

            <View style={[styles.card, { alignItems: 'center', paddingVertical: 30 }]}>
                <View style={[styles.profileBadge, { width: 80, height: 80, borderRadius: 40, marginBottom: 16 }]}>
                    <Text style={[styles.profileInitials, { fontSize: 32 }]}>
                        {userData ? userData.fullName?.substring(0, 2).toUpperCase() : 'US'}
                    </Text>
                </View>
                <Text style={{ color: '#FFFFFF', fontSize: 24, fontWeight: 'bold', marginBottom: 4 }}>
                    {userData ? userData.fullName : 'Yükleniyor...'}
                </Text>
                <Text style={{ color: '#AAAAAA', fontSize: 16, marginBottom: 16 }}>
                    @{userData ? userData.username : 'kullanici_adi'}
                </Text>

                <View style={styles.row}>
                    <View style={{ alignItems: 'center', marginHorizontal: 20 }}>
                        <Text style={{ color: '#FFFFFF', fontSize: 20, fontWeight: 'bold' }}>
                            ⭐ {reviews.length > 0 ? (reviews.reduce((acc, curr) => acc + curr.rating, 0) / reviews.length).toFixed(1) : '5.0'}
                        </Text>
                        <Text style={{ color: '#AAAAAA', fontSize: 14 }}>Ortalama Puan</Text>
                    </View>
                    <View style={{ alignItems: 'center', marginHorizontal: 20 }}>
                        <Text style={{ color: '#FFFFFF', fontSize: 20, fontWeight: 'bold' }}>{reviews.length}</Text>
                        <Text style={{ color: '#AAAAAA', fontSize: 14 }}>Değerlendirme</Text>
                    </View>
                </View>
            </View>

            <View style={styles.card}>
                <View style={[styles.row, { justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }]}>
                    <Text style={[styles.subTitle, { marginBottom: 0 }]}>Hesap Bilgileri</Text>
                    <TouchableOpacity onPress={() => setIsEditingProfile(!isEditingProfile)}>
                        <Text style={{ color: '#FF9800', fontWeight: 'bold' }}>
                            {isEditingProfile ? 'İptal Et' : 'Düzenle'}
                        </Text>
                    </TouchableOpacity>
                </View>

                <View style={[styles.historyItem, { borderBottomWidth: isEditingProfile ? 0 : 1 }]}>
                    <Text style={{ color: '#AAAAAA' }}>Ad Soyad</Text>
                    {isEditingProfile ? (
                        <TextInput
                            style={[styles.input, { flex: 1, marginLeft: 16, marginBottom: 0, padding: 8 }]}
                            value={editFullName}
                            onChangeText={setEditFullName}
                            placeholderTextColor="#AAAAAA"
                        />
                    ) : (
                        <Text style={{ color: '#FFFFFF' }}>{userData ? userData.fullName : 'Yükleniyor...'}</Text>
                    )}
                </View>
                <View style={[styles.historyItem, { borderBottomWidth: isEditingProfile ? 0 : 1 }]}>
                    <Text style={{ color: '#AAAAAA' }}>Kullanıcı Adı</Text>
                    {isEditingProfile ? (
                        <TextInput
                            style={[styles.input, { flex: 1, marginLeft: 16, marginBottom: 0, padding: 8 }]}
                            value={editUsername}
                            onChangeText={setEditUsername}
                            autoCapitalize="none"
                            placeholderTextColor="#AAAAAA"
                        />
                    ) : (
                        <Text style={{ color: '#FFFFFF' }}>@{userData ? userData.username : 'kullanici_adi'}</Text>
                    )}
                </View>
                <View style={[styles.historyItem, { borderBottomWidth: isEditingProfile ? 0 : 1 }]}>
                    <Text style={{ color: '#AAAAAA' }}>Telefon</Text>
                    {isEditingProfile ? (
                        <TextInput
                            style={[styles.input, { flex: 1, marginLeft: 16, marginBottom: 0, padding: 8 }]}
                            value={editPhone}
                            onChangeText={setEditPhone}
                            keyboardType="phone-pad"
                            placeholderTextColor="#AAAAAA"
                        />
                    ) : (
                        <Text style={{ color: '#FFFFFF' }}>{userData ? userData.phone : 'Yükleniyor...'}</Text>
                    )}
                </View>
                <View style={styles.historyItem}>
                    <Text style={{ color: '#AAAAAA' }}>E-Posta</Text>
                    <Text style={{ color: '#FFFFFF' }}>{userData ? userData.email : 'Yükleniyor...'}</Text>
                </View>
                <View style={styles.historyItem}>
                    <Text style={{ color: '#AAAAAA' }}>Rol</Text>
                    <Text style={{ color: '#FF9800', fontWeight: 'bold' }}>{userData ? userData.role : 'Sürücü'}</Text>
                </View>

                {isEditingProfile && (
                    <TouchableOpacity
                        style={[styles.primaryButton, { marginTop: 16 }]}
                        onPress={handleUpdateProfile}
                        disabled={updatingProfile}
                    >
                        {updatingProfile ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Kaydet</Text>}
                    </TouchableOpacity>
                )}
            </View>

            <View style={styles.card}>
                <Text style={styles.subTitle}>Son Değerlendirmeler</Text>
                {reviews.length === 0 ? (
                    <Text style={{ color: '#AAAAAA' }}>Henüz bir değerlendirme almadınız.</Text>
                ) : (
                    reviews.slice(0, 5).map((rev) => (
                        <View key={rev.id} style={{ borderBottomWidth: 1, borderBottomColor: '#333', paddingVertical: 12 }}>
                            <View style={[styles.row, { justifyContent: 'space-between', marginBottom: 6 }]}>
                                <Text style={{ color: '#FFF', fontWeight: 'bold' }}>{rev.passengerName}</Text>
                                <Text style={{ color: '#FFC107' }}>
                                    {[...Array(5)].map((_, i) => (i < rev.rating ? '★' : '☆')).join('')}
                                </Text>
                            </View>
                            {rev.comment ? (
                                <Text style={{ color: '#AAAAAA', fontStyle: 'italic', marginBottom: 6 }}>"{rev.comment}"</Text>
                            ) : null}
                            <Text style={{ color: '#666', fontSize: 12 }}>
                                {new Date(rev.createdAt).toLocaleDateString('tr-TR')}
                            </Text>
                        </View>
                    ))
                )}
            </View>

            <TouchableOpacity
                style={[styles.dangerButtonOutline, { marginTop: 20, paddingVertical: 16 }]}
                activeOpacity={0.8}
                onPress={() => {
                    Alert.alert(
                        "Çıkış Yap",
                        "Hesabınızdan çıkış yapmak istediğinize emin misiniz?",
                        [
                            { text: "İptal", style: "cancel" },
                            {
                                text: "Çıkış Yap", style: "destructive", onPress: async () => {
                                    try {
                                        const currentUser = auth.currentUser;
                                        if (locationSubRef.current) {
                                            locationSubRef.current.remove();
                                            locationSubRef.current = null;
                                        }
                                        if (currentUser && isOnlineRef.current) {
                                            isOnlineRef.current = false;
                                            await deleteDoc(doc(db, 'ActiveDrivers', currentUser.uid)).catch(console.error);
                                        }
                                        await auth.signOut();
                                        if (onLogout) {
                                            onLogout();
                                        }
                                    } catch (error) {
                                        console.error("Çıkış yaparken hata:", error);
                                        Alert.alert("Hata", "Çıkış işlemi başarısız oldu.");
                                    }
                                }
                            }
                        ]
                    );
                }}
            >
                <Text style={[styles.dangerButtonText, { fontSize: 16 }]}>Çıkış Yap</Text>
            </TouchableOpacity>
        </ScrollView>
    );

    return (
        <SafeAreaView style={styles.container}>
            {/* Üst Başlık */}
            <View style={styles.header}>
                <Text style={styles.headerTitle}>Sürücü Paneli</Text>

                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                    <SwipeToggle isOnline={isOnline} onToggle={toggleOnlineStatus} loading={loading} />

                    <TouchableOpacity style={styles.profileBadge} onPress={() => setActiveTab('Profil')} activeOpacity={0.8}>
                        <Text style={styles.profileInitials}>
                            {userData ? userData.fullName?.substring(0, 2).toUpperCase() : 'US'}
                        </Text>
                    </TouchableOpacity>
                </View>
            </View>

            {/* İçerik Alanı */}
            <View style={styles.contentArea}>
                {activeTab === 'YeniSefer' && renderYeniSefer()}
                {activeTab === 'Seferlerim' && renderSeferlerim()}
                {activeTab === 'TSPLab' && (
                    <TspBenchmarkLab
                        driverLocation={
                            currentLocation
                                ? {
                                      latitude: currentLocation.coords.latitude,
                                      longitude: currentLocation.coords.longitude,
                                  }
                                : null
                        }
                        vehicleType={vehicle}
                        liveInstantRides={activeInstantRides}
                    />
                )}
                {activeTab === 'Talepler' && renderTalepler()}
                {activeTab === 'Harita' && renderHarita()}
                {activeTab === 'Kazanc' && renderKazanc()}
                {activeTab === 'Profil' && renderProfil()}
            </View>

            {/* Gelen Anlık Sürüş İsteği Modalı */}
            {incomingRide && (
                <Modal
                    transparent={true}
                    visible={!!incomingRide}
                    animationType="slide"
                    onRequestClose={() => { }}
                >
                    <View style={styles.modalOverlay}>
                        <View style={styles.modalContent}>
                            <Text style={styles.modalTitle}>🎉 Yeni Sürüş İsteği!</Text>

                            <View style={{ width: '100%', marginBottom: 20 }}>
                                <View style={styles.historyItem}>
                                    <Text style={{ color: '#AAAAAA' }}>Yolcu:</Text>
                                    <Text style={{ color: '#FFF', fontWeight: 'bold' }}>{incomingRide.passengerName}</Text>
                                </View>
                                <View style={styles.historyItem}>
                                    <Text style={{ color: '#AAAAAA' }}>Güzergah:</Text>
                                    <Text style={{ color: '#FFF', fontWeight: 'bold' }}>{incomingRide.origin} ➔ {incomingRide.destination}</Text>
                                </View>
                                <View style={styles.historyItem}>
                                    <Text style={{ color: '#AAAAAA' }}>Araç Tipi:</Text>
                                    <Text style={{ color: '#FFF', fontWeight: 'bold' }}>{incomingRide.vehicleType}</Text>
                                </View>
                                <View style={[styles.historyItem, { borderBottomWidth: 0, marginTop: 10, alignItems: 'center', justifyContent: 'center' }]}>
                                    <Text style={{ color: '#4CAF50', fontSize: 24, fontWeight: 'bold' }}>₺ {incomingRide.price}</Text>
                                </View>
                            </View>

                            <View style={[styles.row, { width: '100%', gap: 10 }]}>
                                <TouchableOpacity
                                    style={[styles.dangerButtonOutline, { flex: 1 }]}
                                    onPress={handleRejectInstantRide}
                                >
                                    <Text style={styles.dangerButtonText}>Reddet</Text>
                                </TouchableOpacity>
                                <TouchableOpacity
                                    style={[styles.primaryButton, { flex: 1, marginTop: 0 }]}
                                    onPress={handleAcceptInstantRide}
                                >
                                    <Text style={styles.primaryButtonText}>Kabul Et</Text>
                                </TouchableOpacity>
                            </View>
                        </View>
                    </View>
                </Modal>
            )}

            <RideChatModal
                visible={!!chatTarget}
                target={chatTarget}
                onClose={() => setChatTarget(null)}
            />

            {/* Alt Menü (Bottom Navigation) */}
            <View style={styles.bottomNav}>
                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('YeniSefer')}
                >
                    <Text style={[styles.navIcon, activeTab === 'YeniSefer' && styles.activeNavIcon]}>⊕</Text>
                    <Text style={[styles.navText, activeTab === 'YeniSefer' && styles.activeNavText]}>Yeni</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('Seferlerim')}
                >
                    <Text style={[styles.navIcon, activeTab === 'Seferlerim' && styles.activeNavIcon]}>📋</Text>
                    <Text style={[styles.navText, activeTab === 'Seferlerim' && styles.activeNavText]}>Seferler</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('TSPLab')}
                >
                    <Text style={[styles.navIcon, activeTab === 'TSPLab' && styles.activeNavIcon]}>⚡</Text>
                    <Text style={[styles.navText, activeTab === 'TSPLab' && styles.activeNavText]}>TSP Lab</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('Talepler')}
                >
                    <Text style={[styles.navIcon, activeTab === 'Talepler' && styles.activeNavIcon]}>🔔</Text>
                    <Text style={[styles.navText, activeTab === 'Talepler' && styles.activeNavText]}>Talepler</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('Harita')}
                >
                    <Text style={[styles.navIcon, activeTab === 'Harita' && styles.activeNavIcon]}>🗺️</Text>
                    <Text style={[styles.navText, activeTab === 'Harita' && styles.activeNavText]}>Harita</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('Kazanc')}
                >
                    <Text style={[styles.navIcon, activeTab === 'Kazanc' && styles.activeNavIcon]}>💵</Text>
                    <Text style={[styles.navText, activeTab === 'Kazanc' && styles.activeNavText]}>Kazanç</Text>
                </TouchableOpacity>
            </View>
        </SafeAreaView>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        backgroundColor: '#121212',
    },
    header: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: 20,
        paddingTop: 40, // Güvenli alan (SafeAreaView padding)
        paddingBottom: 20,
        backgroundColor: '#1E1E1E',
        borderBottomWidth: 1,
        borderBottomColor: '#333333',
    },
    headerTitle: {
        fontSize: 24,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    profileBadge: {
        backgroundColor: '#FF9800',
        width: 40,
        height: 40,
        borderRadius: 20,
        alignItems: 'center',
        justifyContent: 'center',
    },
    profileInitials: {
        color: '#FFFFFF',
        fontWeight: 'bold',
        fontSize: 16,
    },
    contentArea: {
        flex: 1,
    },
    scrollContent: {
        padding: 20,
        paddingBottom: 40,
    },
    sectionTitle: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#FFFFFF',
        marginBottom: 20,
    },
    card: {
        backgroundColor: '#1E1E1E',
        borderRadius: 16,
        padding: 20,
        marginBottom: 20,
    },
    label: {
        color: '#AAAAAA',
        fontSize: 14,
        marginBottom: 8,
        fontWeight: '500',
    },
    input: {
        backgroundColor: '#333333',
        borderRadius: 12,
        padding: 14,
        color: '#FFFFFF',
        fontSize: 16,
        marginBottom: 16,
    },
    verticalCityScroll: {
        maxHeight: 150,
        marginBottom: 16,
        backgroundColor: '#2A2A2A',
        borderRadius: 12,
        paddingVertical: 4,
        borderWidth: 1,
        borderColor: '#333333',
    },
    cityRow: {
        paddingVertical: 12,
        paddingHorizontal: 16,
        borderBottomWidth: 1,
        borderBottomColor: '#333333',
    },
    activeCityRow: {
        backgroundColor: 'rgba(255, 152, 0, 0.15)',
        borderBottomColor: 'transparent',
    },
    cityRowText: {
        color: '#AAAAAA',
        fontSize: 16,
        fontWeight: '500',
    },
    activeCityRowText: {
        color: '#FF9800',
        fontWeight: 'bold',
    },
    verticalTimeScroll: {
        maxHeight: 140,
        backgroundColor: '#2A2A2A',
        borderRadius: 12,
        paddingVertical: 4,
        borderWidth: 1,
        borderColor: '#333333',
    },
    timeRow: {
        paddingVertical: 12,
        paddingHorizontal: 16,
        alignItems: 'center',
    },
    activeTimeRow: {
        backgroundColor: 'rgba(255, 152, 0, 0.15)',
    },
    timeRowText: {
        color: '#AAAAAA',
        fontSize: 16,
        fontWeight: '500',
    },
    activeTimeRowText: {
        color: '#FF9800',
        fontWeight: 'bold',
    },
    row: {
        flexDirection: 'row',
    },
    flex1: {
        flex: 1,
    },
    vehicleButtons: {
        flexDirection: 'row',
        gap: 10,
        marginBottom: 24,
    },
    vehicleButton: {
        flex: 1,
        backgroundColor: '#333333',
        paddingVertical: 12,
        borderRadius: 10,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: '#333333',
    },
    activeVehicleButton: {
        borderColor: '#FF9800',
        backgroundColor: 'rgba(255, 152, 0, 0.1)',
    },
    vehicleText: {
        color: '#AAAAAA',
        fontWeight: '600',
    },
    activeVehicleText: {
        color: '#FF9800',
    },
    primaryButton: {
        backgroundColor: '#FF9800',
        paddingVertical: 16,
        borderRadius: 12,
        alignItems: 'center',
        shadowColor: '#FF9800',
        shadowOpacity: 0.3,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 4 },
    },
    primaryButtonText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: 'bold',
    },
    cardHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 10,
    },
    tripRoute: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    tripStatus: {
        backgroundColor: 'rgba(76, 175, 80, 0.2)',
        color: '#4CAF50',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        fontSize: 12,
        fontWeight: 'bold',
    },
    tripDetail: {
        color: '#AAAAAA',
        fontSize: 14,
        marginBottom: 6,
    },
    divider: {
        height: 1,
        backgroundColor: '#333333',
        marginVertical: 16,
    },
    subTitle: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '600',
        marginBottom: 12,
    },
    requestItem: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        backgroundColor: '#333333',
        padding: 12,
        borderRadius: 10,
        marginBottom: 16,
    },
    requestName: {
        color: '#FFFFFF',
        fontWeight: '600',
        fontSize: 15,
    },
    requestDetail: {
        color: '#AAAAAA',
        fontSize: 12,
        marginTop: 4,
    },
    actionButtons: {
        flexDirection: 'row',
        gap: 8,
    },
    acceptButton: {
        backgroundColor: '#4CAF50',
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    rejectButton: {
        backgroundColor: '#F44336',
        width: 36,
        height: 36,
        borderRadius: 18,
        alignItems: 'center',
        justifyContent: 'center',
    },
    actionButtonText: {
        color: '#FFFFFF',
        fontWeight: 'bold',
        fontSize: 16,
    },
    dangerButton: {
        backgroundColor: 'rgba(244, 67, 54, 0.1)',
        borderWidth: 1,
        borderColor: '#F44336',
        paddingVertical: 14,
        borderRadius: 12,
        alignItems: 'center',
    },
    dangerButtonText: {
        color: '#F44336',
        fontWeight: '600',
    },
    earningsGrid: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginBottom: 20,
        gap: 16,
    },
    earningCard: {
        flex: 1,
        padding: 20,
        borderRadius: 16,
        alignItems: 'flex-start',
    },
    earningLabel: {
        color: 'rgba(255,255,255,0.8)',
        fontSize: 14,
        marginBottom: 8,
        fontWeight: '500',
    },
    earningValue: {
        color: '#FFFFFF',
        fontSize: 24,
        fontWeight: 'bold',
    },
    historyItem: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: '#333333',
    },
    historyRoute: {
        color: '#FFFFFF',
        fontSize: 15,
    },
    historyAmount: {
        color: '#4CAF50',
        fontWeight: 'bold',
    },
    bottomNav: {
        flexDirection: 'row',
        backgroundColor: '#1E1E1E',
        paddingVertical: 12,
        paddingBottom: 24, // iOS Home Indicator için
        borderTopWidth: 1,
        borderTopColor: '#333333',
    },
    navItem: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
    },
    navIcon: {
        fontSize: 20,
        color: '#AAAAAA',
        marginBottom: 4,
    },
    activeNavIcon: {
        color: '#FF9800',
    },
    navText: {
        fontSize: 12,
        color: '#AAAAAA',
        fontWeight: '500',
    },
    activeNavText: {
        color: '#FF9800',
    },
    dangerButtonOutline: {
        borderWidth: 1,
        borderColor: '#F44336',
        paddingVertical: 12,
        borderRadius: 10,
        alignItems: 'center',
    },
    onlineToggleBtn: {
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: 20,
        borderWidth: 1,
        borderColor: '#555555'
    },
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20
    },
    modalContent: {
        backgroundColor: '#1E1E1E',
        borderRadius: 16,
        padding: 24,
        width: '100%',
        alignItems: 'center'
    },
    modalTitle: {
        color: '#FFF',
        fontSize: 20,
        fontWeight: 'bold',
        marginBottom: 16
    },
    mapActionOverlay: {
        position: 'absolute',
        bottom: 20,
        left: 20,
        right: 20,
        backgroundColor: '#1E1E1E',
        padding: 20,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: '#333',
        elevation: 10,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: -4 },
        shadowOpacity: 0.3,
        shadowRadius: 5,
    }
});
