import React, { useState, useEffect, useMemo } from 'react';
import {
    StyleSheet,
    Text,
    View,
    TextInput,
    TouchableOpacity,
    ScrollView,
    SafeAreaView,
    Image,
    Alert,
    ActivityIndicator,
    KeyboardAvoidingView,
    Platform,
    Modal,
} from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { auth, db } from '../config/firebase';
import { collection, query, where, getDocs, doc, addDoc, getDoc, updateDoc, onSnapshot } from 'firebase/firestore';
import { calculateRoute, CITY_NAMES } from '../utils/routing';
import {
    calculateCorridorShapleyBreakdown,
    calculateSuggestedPrice,
    calculateUrbanRideFareTL,
} from '../utils/pricing';
import {
    CandidateDriver,
    GeoPoint,
    MatchingPassengerRequest,
    rankDriversForSinglePassenger,
    solveOptimalDriverMatching,
} from '../algorithms';
import AStarComparisonCard from '../components/algorithms/AStarComparisonCard';
import RideChatModal, { ChatContextTarget } from '../components/chat/RideChatModal';
import {
    interpolateAlongPolyline,
    useRoadGeometry,
} from '../services/roadGeometryService';

import * as Location from 'expo-location';
import MapView, { Marker, Polyline } from 'react-native-maps';

type PassengerTabType = 'Ara' | 'Biletlerim' | 'Harita' | 'Cuzdan' | 'Profil';

interface PassengerDashboardProps {
    onLogout?: () => void;
}

export default function PassengerDashboardScreen({ onLogout }: PassengerDashboardProps) {
    const [activeTab, setActiveTab] = useState<PassengerTabType>('Ara');

    // Araç Arama State
    const [searchOrigin, setSearchOrigin] = useState('');
    const [searchDestination, setSearchDestination] = useState('');
    const [searchDate, setSearchDate] = useState(new Date());
    const [filterByDate, setFilterByDate] = useState(true);
    const [showDatePicker, setShowDatePicker] = useState(false);

    const [loading, setLoading] = useState(false);
    const [searchResults, setSearchResults] = useState<any[]>([]);

    const [userData, setUserData] = useState<any>(null);
    const [isEditingProfile, setIsEditingProfile] = useState(false);
    const [editFullName, setEditFullName] = useState('');
    const [editPhone, setEditPhone] = useState('');
    const [editUsername, setEditUsername] = useState('');
    const [updatingProfile, setUpdatingProfile] = useState(false);

    const [myReservations, setMyReservations] = useState<any[]>([]);
    const [tripStatuses, setTripStatuses] = useState<Record<string, string>>({});

    // Canlı Cüzdan State'leri
    const [walletTransactions, setWalletTransactions] = useState<any[]>([]);
    const [showTopUpPanel, setShowTopUpPanel] = useState(false);
    const [customTopUpAmount, setCustomTopUpAmount] = useState('500');
    const [processingTopUp, setProcessingTopUp] = useState(false);

    // Değerlendirme Modal State'leri
    const [isRatingModalVisible, setIsRatingModalVisible] = useState(false);
    const [selectedReservationForRating, setSelectedReservationForRating] = useState<any>(null);
    const [ratingValue, setRatingValue] = useState(5);
    const [reviewText, setReviewText] = useState('');
    const [submittingReview, setSubmittingReview] = useState(false);

    // Sürücü Bilgi Modal State'leri
    const [isDriverModalVisible, setIsDriverModalVisible] = useState(false);
    const [selectedDriverProfile, setSelectedDriverProfile] = useState<any>(null);
    const [driverReviews, setDriverReviews] = useState<any[]>([]);
    const [loadingDriver, setLoadingDriver] = useState(false);

    // Harita ve Anlık Sürüş State'leri
    const [passengerLocation, setPassengerLocation] = useState<Location.LocationObject | null>(null);
    const [activeDrivers, setActiveDrivers] = useState<any[]>([]);
    const [selectedMapDriver, setSelectedMapDriver] = useState<any>(null);
    const [mapDestination, setMapDestination] = useState('');
    const [mapDestinationCoord, setMapDestinationCoord] = useState<GeoPoint | null>(null);
    const [demoFleetEnabled, setDemoFleetEnabled] = useState(false);
    const [matchingSummary, setMatchingSummary] = useState<string | null>(null);
    const [currentInstantRide, setCurrentInstantRide] = useState<any>(null);
    const [chatTarget, setChatTarget] = useState<ChatContextTarget | null>(null);
    const [approachSimRunning, setApproachSimRunning] = useState(false);
    const [approachProgress, setApproachProgress] = useState(0);

    useEffect(() => {
        const user = auth.currentUser;
        if (!user) return;

        const q = query(collection(db, 'Reservations'), where('passengerId', '==', user.uid));
        const unsubscribe = onSnapshot(q, (snapshot) => {
            const resData: any[] = snapshot.docs.map((docSnap) => ({
                id: docSnap.id,
                ...docSnap.data(),
            }));

            resData.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setMyReservations(resData);
        });

        return () => unsubscribe();
    }, []);

    // Rezervasyonlara bağlı seferlerin (Trips) durumunu gerçek zamanlı dinle
    const trackedTripIdsKey = Array.from(
        new Set(myReservations.map((r) => r.tripId).filter(Boolean))
    )
        .sort()
        .join(',');

    useEffect(() => {
        if (!trackedTripIdsKey) return;
        const tripIds = trackedTripIdsKey.split(',');
        const unsubscribers = tripIds.map((tripId) =>
            onSnapshot(doc(db, 'Trips', tripId), (tripSnap) => {
                if (tripSnap.exists()) {
                    const status = tripSnap.data().status;
                    setTripStatuses((prev) =>
                        prev[tripId] === status ? prev : { ...prev, [tripId]: status }
                    );
                }
            })
        );

        return () => {
            unsubscribers.forEach((unsub) => unsub());
        };
    }, [trackedTripIdsKey]);

    useEffect(() => {
        const user = auth.currentUser;
        if (!user) return;

        // Kullanıcı profili ve cüzdan bakiyesini gerçek zamanlı dinle
        const unsubscribeUser = onSnapshot(doc(db, 'Users', user.uid), (userDocSnap) => {
            if (userDocSnap.exists()) {
                const data = userDocSnap.data();
                setUserData(data);
                setEditFullName((prev) => (prev ? prev : data.fullName || ''));
                setEditPhone((prev) => (prev ? prev : data.phone || ''));
                setEditUsername((prev) => (prev ? prev : data.username || ''));
            }
        });

        // Cüzdan işlem geçmişini gerçek zamanlı dinle
        const qWallet = query(
            collection(db, 'WalletTransactions'),
            where('userId', '==', user.uid)
        );
        const unsubscribeWallet = onSnapshot(qWallet, (snapshot) => {
            const txList = snapshot.docs.map((d) => ({ id: d.id, ...d.data() })) as any[];
            txList.sort(
                (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
            setWalletTransactions(txList);
        });

        // Aktif Sürücüleri Dinle
        const qDrivers = query(collection(db, 'ActiveDrivers'), where('isAvailable', '==', true));
        const unsubscribeDrivers = onSnapshot(qDrivers, (snapshot) => {
            const driversData: any[] = [];
            snapshot.forEach((docSnap) => {
                driversData.push({ id: docSnap.id, ...docSnap.data() });
            });
            setActiveDrivers(driversData);
        });

        // Kendi Anlık Sürüş İsteğimizi Dinle
        const qRide = query(
            collection(db, 'InstantRides'),
            where('passengerId', '==', user.uid)
        );
        const unsubscribeRide = onSnapshot(qRide, (snapshot) => {
            // Aktif olanı alacağız (tamamlanmamış ve iptal edilmemiş)
            const activeRide = snapshot.docs
                .map(d => ({ id: d.id, ...d.data() }))
                .find((r: any) => r.status !== 'completed' && r.status !== 'rejected' && r.status !== 'cancelled');

            setCurrentInstantRide(activeRide || null);
        });

        return () => {
            unsubscribeUser();
            unsubscribeWallet();
            unsubscribeDrivers();
            unsubscribeRide();
        };
    }, []);

    // Harita sekmesine geçildiğinde konum izni iste
    useEffect(() => {
        if (activeTab === 'Harita') {
            (async () => {
                const { status } = await Location.requestForegroundPermissionsAsync();
                if (status === 'granted') {
                    const loc = await Location.getCurrentPositionAsync({});
                    setPassengerLocation(loc);
                } else {
                    Alert.alert('Hata', 'Haritayı kullanmak için konum izni gereklidir.');
                }
            })();
        }
    }, [activeTab]);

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

    const cities = CITY_NAMES;

    const handleSearch = async () => {
        if (!searchOrigin || !searchDestination) {
            Alert.alert('Bilgi', 'Lütfen kalkış ve varış noktalarını girin.');
            return;
        }

        if (searchOrigin === searchDestination) {
            Alert.alert('Geçersiz Güzergâh', 'Kalkış ve varış şehri aynı olamaz.');
            return;
        }

        const formattedSearchDate = `${searchDate.getDate().toString().padStart(2, '0')}/${(searchDate.getMonth() + 1).toString().padStart(2, '0')}/${searchDate.getFullYear()}`;

        setLoading(true);
        try {
            // Sadece aktif seferleri çekiyoruz (rota array'i olan veya doğrudan rota belirten)
            const q = query(
                collection(db, 'Trips'),
                where('status', '==', 'Aktif')
            );
            const [querySnapshot, approvedResSnap] = await Promise.all([
                getDocs(q),
                getDocs(query(collection(db, 'Reservations'), where('status', '==', 'Onaylandı'))),
            ]);

            const bookingsByTrip: Record<string, Array<{ origin: string; destination: string }>> = {};
            approvedResSnap.forEach((rDoc) => {
                const rData = rDoc.data();
                if (rData.tripId && rData.tripInfo?.origin && rData.tripInfo?.destination) {
                    if (!bookingsByTrip[rData.tripId]) bookingsByTrip[rData.tripId] = [];
                    bookingsByTrip[rData.tripId].push({
                        origin: rData.tripInfo.origin,
                        destination: rData.tripInfo.destination,
                    });
                }
            });

            const results: any[] = [];

            querySnapshot.forEach((docSnap) => {
                const data = docSnap.data();
                const route: string[] =
                    Array.isArray(data.route) && data.route.length >= 2
                        ? data.route
                        : calculateRoute(data.origin, data.destination).path;
                const totalSeats = data.totalSeats ?? 3;
                const availableSeats = data.availableSeats ?? 3;

                if (availableSeats <= 0) return;
                if (filterByDate && data.date !== formattedSearchDate) return;

                // 1. Önce doğrudan origin/destination eşleşiyor mu diye bakalım
                const directMatch = data.origin === searchOrigin && data.destination === searchDestination;

                // 2. Eğer ara durakları varsa (route dizisi), sırasıyla yol üzerinde mi diye bakalım
                const originIndex = route.indexOf(searchOrigin);
                const destIndex = route.indexOf(searchDestination);
                const routeMatch = originIndex !== -1 && destIndex !== -1 && originIndex < destIndex;

                if (directMatch || routeMatch) {
                    const isSegment = !directMatch;
                    const { distance } = calculateRoute(searchOrigin, searchDestination);
                    const suggestedPrice = calculateSuggestedPrice(distance, data.vehicleType || 'Sedan');
                    const basePrice = isSegment && suggestedPrice > 0 ? suggestedPrice : data.price;

                    const existingBookings = [...(bookingsByTrip[docSnap.id] || [])];
                    const impliedOccupied = Math.max(0, totalSeats - availableSeats);
                    while (existingBookings.length < impliedOccupied) {
                        existingBookings.push({ origin: data.origin, destination: data.destination });
                    }

                    const shapleyBreakdown = calculateCorridorShapleyBreakdown(
                        route,
                        searchOrigin,
                        searchDestination,
                        data.vehicleType || 'Sedan',
                        existingBookings,
                        Number(data.price) || undefined
                    );

                    const effectivePrice =
                        shapleyBreakdown && shapleyBreakdown.overlappingPassengers > 0
                            ? shapleyBreakdown.shapleySharedPriceTL
                            : basePrice;

                    results.push({
                        id: docSnap.id,
                        ...data,
                        route,
                        fullOrigin: data.origin,
                        fullDestination: data.destination,
                        passengerOrigin: searchOrigin,
                        passengerDestination: searchDestination,
                        isSegment,
                        availableSeats,
                        totalSeats,
                        soloPrice: shapleyBreakdown ? shapleyBreakdown.soloPriceTL : basePrice,
                        shapleyBreakdown,
                        price: effectivePrice,
                    });
                }
            });

            setSearchResults(results);
            if (results.length === 0) {
                Alert.alert(
                    'Bilgi',
                    filterByDate
                        ? `${formattedSearchDate} tarihinde uygun boş koltuklu sefer bulunamadı. İsterseniz "Tüm Tarihler" seçeneğiyle arayabilirsiniz.`
                        : 'Arama kriterlerinize uygun boş koltuklu sefer bulunamadı.'
                );
            }
        } catch (err: any) {
            console.error(err);
            Alert.alert('Hata', 'Arama sırasında bir hata oluştu: ' + err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleReservation = async (trip: any) => {
        const user = auth.currentUser;
        if (!user) {
            Alert.alert("Hata", "Oturum açmanız gerekiyor.");
            return;
        }

        const alreadyBooked = myReservations.some(
            (r) => r.tripId === trip.id && (r.status === 'Bekliyor' || r.status === 'Onaylandı')
        );
        if (alreadyBooked) {
            Alert.alert("Mükerrer Başvuru", "Bu sefere zaten aktif bir rezervasyon başvurunuz bulunuyor.");
            return;
        }

        const bookingOrigin = trip.passengerOrigin || trip.origin;
        const bookingDestination = trip.passengerDestination || trip.destination;

        Alert.alert(
            "Rezervasyon Onayı",
            `${bookingOrigin} ➔ ${bookingDestination} (₺${trip.price}) seferine rezervasyon yapmak istiyor musunuz?`,
            [
                { text: "İptal", style: "cancel" },
                {
                    text: "Evet, Yap", onPress: async () => {
                        try {
                            setLoading(true);
                            const latestTripSnap = await getDoc(doc(db, 'Trips', trip.id));
                            if (!latestTripSnap.exists() || latestTripSnap.data().status !== 'Aktif') {
                                Alert.alert("Uyarı", "Bu sefer artık aktif değil.");
                                return;
                            }
                            if ((latestTripSnap.data().availableSeats ?? 3) <= 0) {
                                Alert.alert("Koltuk Dolu", "Bu seferde boş koltuk kalmadı.");
                                return;
                            }

                            await addDoc(collection(db, 'Reservations'), {
                                tripId: trip.id,
                                passengerId: user.uid,
                                passengerName: userData?.fullName || 'Yolcu',
                                driverId: trip.driverId,
                                status: 'Bekliyor',
                                isReviewed: false,
                                createdAt: new Date().toISOString(),
                                tripInfo: {
                                    origin: bookingOrigin,
                                    destination: bookingDestination,
                                    fullOrigin: trip.fullOrigin || trip.origin,
                                    fullDestination: trip.fullDestination || trip.destination,
                                    date: trip.date,
                                    time: trip.time,
                                    price: trip.price
                                }
                            });
                            Alert.alert("Başarılı", "Rezervasyon talebiniz sürücüye iletildi.");
                        } catch (error: any) {
                            console.error("Rezervasyon hatası", error);
                            Alert.alert("Hata", "Rezervasyon yapılamadı: " + error.message);
                        } finally {
                            setLoading(false);
                        }
                    }
                }
            ]
        );
    };

    // Harita üzerindeki gerçek + (açıksa) demo sürücü havuzu
    const baseCoord: GeoPoint = useMemo(
        () =>
            passengerLocation
                ? {
                      latitude: passengerLocation.coords.latitude,
                      longitude: passengerLocation.coords.longitude,
                  }
                : { latitude: 41.0082, longitude: 28.9784 },
        [passengerLocation]
    );

    const displayedMapDrivers = useMemo(() => {
        if (!demoFleetEnabled) return activeDrivers;
        const demoDrivers = [
            {
                driverId: 'demo-drv-1',
                fullName: 'Kemal A. (Demo)',
                vehicleType: 'Sedan',
                rating: 4.9,
                latitude: baseCoord.latitude + 0.009,
                longitude: baseCoord.longitude + 0.008,
                isDemo: true,
            },
            {
                driverId: 'demo-drv-2',
                fullName: 'Ayşe T. (Demo)',
                vehicleType: 'SUV',
                rating: 4.8,
                latitude: baseCoord.latitude - 0.013,
                longitude: baseCoord.longitude + 0.006,
                isDemo: true,
            },
            {
                driverId: 'demo-drv-3',
                fullName: 'Murat K. (Demo)',
                vehicleType: 'Minivan',
                rating: 5.0,
                latitude: baseCoord.latitude + 0.005,
                longitude: baseCoord.longitude - 0.011,
                isDemo: true,
            },
            {
                driverId: 'demo-drv-4',
                fullName: 'Ece S. (Demo)',
                vehicleType: 'Sedan',
                rating: 4.7,
                latitude: baseCoord.latitude + 0.021,
                longitude: baseCoord.longitude + 0.019,
                isDemo: true,
            },
        ];
        return [...activeDrivers, ...demoDrivers];
    }, [activeDrivers, demoFleetEnabled, baseCoord]);

    const resolvedDestinationCoord: GeoPoint = useMemo(() => {
        if (mapDestinationCoord) return mapDestinationCoord;
        return {
            latitude: baseCoord.latitude + 0.026,
            longitude: baseCoord.longitude + 0.022,
        };
    }, [mapDestinationCoord, baseCoord]);

    const dynamicInstantQuote = useMemo(() => {
        const vType = selectedMapDriver?.vehicleType || 'Sedan';
        return calculateUrbanRideFareTL(baseCoord, resolvedDestinationCoord, vType);
    }, [baseCoord, resolvedDestinationCoord, selectedMapDriver]);

    const passengerDestWaypoints = useMemo(
        () => (mapDestinationCoord ? [baseCoord, mapDestinationCoord] : []),
        [baseCoord, mapDestinationCoord]
    );

    const matchedDriverForApproach = useMemo(() => {
        if (selectedMapDriver) {
            return {
                latitude: selectedMapDriver.latitude,
                longitude: selectedMapDriver.longitude,
            };
        }
        if (currentInstantRide) {
            const liveDrv = displayedMapDrivers.find(
                (d) => d.driverId === currentInstantRide.driverId
            );
            if (liveDrv) {
                return { latitude: liveDrv.latitude, longitude: liveDrv.longitude };
            }
            return {
                latitude: baseCoord.latitude + 0.011,
                longitude: baseCoord.longitude + 0.009,
            };
        }
        return null;
    }, [selectedMapDriver, currentInstantRide, displayedMapDrivers, baseCoord]);

    const driverToPassengerWaypoints = useMemo(
        () => (matchedDriverForApproach ? [matchedDriverForApproach, baseCoord] : []),
        [matchedDriverForApproach, baseCoord]
    );

    const passengerDestGeometry = useRoadGeometry(
        passengerDestWaypoints,
        activeTab === 'Harita' && passengerDestWaypoints.length >= 2
    );
    const driverApproachGeometry = useRoadGeometry(
        driverToPassengerWaypoints,
        activeTab === 'Harita' && driverToPassengerWaypoints.length >= 2
    );

    useEffect(() => {
        setApproachSimRunning(false);
        setApproachProgress(0);
    }, [selectedMapDriver?.driverId, currentInstantRide?.id]);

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
        }, 420);
        return () => clearInterval(timer);
    }, [approachSimRunning]);

    const liveApproachState = useMemo(
        () => interpolateAlongPolyline(driverApproachGeometry.coordinates, approachProgress),
        [driverApproachGeometry.coordinates, approachProgress]
    );

    const handleSmartHungarianMatch = () => {
        if (displayedMapDrivers.length === 0) {
            Alert.alert(
                'Aktif Sürücü Yok',
                'Şu anda çevrimiçi sürücü bulunmuyor. Harita üstündeki "🧪 Demo Filosu" butonunu açarak Macar Algoritması eşleştirmesini canlı test edebilirsiniz.'
            );
            return;
        }

        const targetDropoff = resolvedDestinationCoord;
        if (!mapDestination) {
            setMapDestination('Teknokent / Kampüs Hedefi');
            setMapDestinationCoord(targetDropoff);
        }

        const candidates: CandidateDriver[] = displayedMapDrivers.map((d) => ({
            driverId: d.driverId,
            fullName: d.fullName,
            vehicleType: d.vehicleType || 'Sedan',
            rating: Number(d.rating || 5.0),
            location: { latitude: d.latitude, longitude: d.longitude },
            availableSeats: 4,
        }));

        // Eşzamanlı bekleyen taleplerle birlikte Kuhn-Munkres global atama koştur
        const multiRequests: MatchingPassengerRequest[] = [
            {
                requestId: 'my-req',
                passengerName: userData?.fullName || 'Ben',
                pickup: baseCoord,
                dropoff: targetDropoff,
            },
            ...(candidates.length >= 3
                ? [
                      {
                          requestId: 'competing-1',
                          passengerName: 'Eşzamanlı Talep #2',
                          pickup: {
                              latitude: baseCoord.latitude + 0.007,
                              longitude: baseCoord.longitude + 0.007,
                          },
                          dropoff: {
                              latitude: baseCoord.latitude + 0.032,
                              longitude: baseCoord.longitude + 0.028,
                          },
                      },
                      {
                          requestId: 'competing-2',
                          passengerName: 'Eşzamanlı Talep #3',
                          pickup: {
                              latitude: baseCoord.latitude - 0.01,
                              longitude: baseCoord.longitude + 0.004,
                          },
                          dropoff: {
                              latitude: baseCoord.latitude - 0.025,
                              longitude: baseCoord.longitude - 0.018,
                          },
                      },
                  ]
                : []),
        ];

        const report = solveOptimalDriverMatching(candidates, multiRequests);
        const myAssignment =
            report.assignments.find((a) => a.requestId === 'my-req') ||
            rankDriversForSinglePassenger(baseCoord, targetDropoff, candidates)[0];

        if (!myAssignment) {
            Alert.alert('Eşleşme Bulunamadı', 'Sapma kısıtlarına uygun sürücü bulunamadı.');
            return;
        }

        const matchedDriverObj = displayedMapDrivers.find(
            (d) => d.driverId === myAssignment.driverId
        );
        if (matchedDriverObj) {
            setSelectedMapDriver(matchedDriverObj);
            const gainNote =
                report.costReductionPercent > 0
                    ? ` • Greedy'ye göre -%${report.costReductionPercent} sistem maliyeti`
                    : '';
            setMatchingSummary(
                `⚡ Kuhn-Munkres O(N³): ${myAssignment.driverName} seçildi (${myAssignment.pickupDistanceKm} km erişim, ~${myAssignment.estimatedPickupMinutes} dk${gainNote})`
            );
        }
    };

    const handleRequestInstantRide = async () => {
        const user = auth.currentUser;
        if (!user || !selectedMapDriver || !mapDestination) {
            Alert.alert('Eksik Bilgi', 'Lütfen haritadan bir sürücü ve hedef adres seçin.');
            return;
        }

        if (selectedMapDriver.isDemo) {
            Alert.alert(
                'Simülasyon Eşleşmesi Doğrulandı ⚡',
                `${selectedMapDriver.fullName} ile ${dynamicInstantQuote.distanceKm} km mesafeli sürüş için dinamik ücret ₺${dynamicInstantQuote.fareTL} olarak hesaplandı. (Gerçek çağrı göndermek için gerçek çevrimiçi sürücü seçin.)`
            );
            return;
        }

        setLoading(true);
        try {
            const { distanceKm, fareTL } = dynamicInstantQuote;

            await addDoc(collection(db, 'InstantRides'), {
                passengerId: user.uid,
                passengerName: userData?.fullName || 'Yolcu',
                driverId: selectedMapDriver.driverId,
                origin: 'Mevcut Konum',
                destination: mapDestination,
                distanceKm,
                price: fareTL.toString(),
                vehicleType: selectedMapDriver.vehicleType,
                matchingAlgorithm: matchingSummary ? 'Hungarian-KuhnMunkres' : 'Manual',
                status: 'pending',
                passengerLat: passengerLocation ? passengerLocation.coords.latitude : baseCoord.latitude,
                passengerLng: passengerLocation ? passengerLocation.coords.longitude : baseCoord.longitude,
                destinationLat: resolvedDestinationCoord.latitude,
                destinationLng: resolvedDestinationCoord.longitude,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            });

            Alert.alert("Başarılı", `Sürücüye ${distanceKm} km (₺${fareTL}) anlık sürüş isteği gönderildi.`);
            setSelectedMapDriver(null);
            setMapDestination('');
            setMapDestinationCoord(null);
            setMatchingSummary(null);

        } catch (error) {
            console.error("Anlık sürüş isteği hatası:", error);
            Alert.alert("Hata", "İstek gönderilemedi.");
        } finally {
            setLoading(false);
        }
    };

    const cancelReservation = async (reservation: any) => {
        Alert.alert(
            "İptal Onayı",
            "Bu rezervasyonu iptal etmek istediğinize emin misiniz?",
            [
                { text: "Vazgeç", style: "cancel" },
                {
                    text: "Evet, İptal Et", style: "destructive", onPress: async () => {
                        try {
                            const wasApproved = reservation.status === 'Onaylandı';
                            await updateDoc(doc(db, 'Reservations', reservation.id), {
                                status: 'İptal Edildi'
                            });
                            if (wasApproved && reservation.tripId) {
                                const tripRef = doc(db, 'Trips', reservation.tripId);
                                const tripSnap = await getDoc(tripRef);
                                if (tripSnap.exists()) {
                                    const data = tripSnap.data();
                                    const totalSeats = data.totalSeats ?? 3;
                                    const currentAvailable = data.availableSeats ?? 0;
                                    await updateDoc(tripRef, {
                                        availableSeats: Math.min(totalSeats, currentAvailable + 1)
                                    });
                                }
                            }
                            Alert.alert('Bilgi', 'Rezervasyonunuz iptal edildi.');
                        } catch (error: any) {
                            Alert.alert('Hata', 'İptal işlemi başarısız: ' + error.message);
                        }
                    }
                }
            ]
        );
    };

    const submitReview = async () => {
        if (!selectedReservationForRating) return;

        setSubmittingReview(true);
        try {
            const targetDriverId = selectedReservationForRating.driverId;

            await addDoc(collection(db, 'Reviews'), {
                tripId: selectedReservationForRating.tripId,
                driverId: targetDriverId,
                passengerId: auth.currentUser?.uid,
                passengerName: userData?.fullName || 'Bilinmeyen Yolcu',
                rating: ratingValue,
                comment: reviewText.trim(),
                createdAt: new Date().toISOString()
            });

            await updateDoc(doc(db, 'Reservations', selectedReservationForRating.id), {
                isReviewed: true
            });

            // Sürücünün ortalama puanını Users ve (varsa) ActiveDrivers koleksiyonuna senkronize et
            if (targetDriverId) {
                const reviewsSnap = await getDocs(
                    query(collection(db, 'Reviews'), where('driverId', '==', targetDriverId))
                );
                if (!reviewsSnap.empty) {
                    let sum = 0;
                    reviewsSnap.forEach((d) => {
                        sum += Number(d.data().rating || 5);
                    });
                    const reviewCount = reviewsSnap.size;
                    const avgRating = Number((sum / reviewCount).toFixed(1));

                    await updateDoc(doc(db, 'Users', targetDriverId), {
                        rating: avgRating,
                        reviewCount
                    }).catch(console.error);

                    const activeDriverRef = doc(db, 'ActiveDrivers', targetDriverId);
                    const activeDriverSnap = await getDoc(activeDriverRef);
                    if (activeDriverSnap.exists()) {
                        await updateDoc(activeDriverRef, { rating: avgRating }).catch(console.error);
                    }
                }
            }

            Alert.alert("Başarılı", "Değerlendirmeniz için teşekkür ederiz!");
            setIsRatingModalVisible(false);
            setRatingValue(5);
            setReviewText('');
            setSelectedReservationForRating(null);

        } catch (error: any) {
            Alert.alert("Hata", "Değerlendirme gönderilemedi: " + error.message);
        } finally {
            setSubmittingReview(false);
        }
    };

    const fetchDriverProfile = async (driverId: string) => {
        setLoadingDriver(true);
        setIsDriverModalVisible(true);
        try {
            // 1. Sürücü Bilgilerini Çek
            const driverDoc = await getDoc(doc(db, 'Users', driverId));
            if (driverDoc.exists()) {
                setSelectedDriverProfile({ id: driverDoc.id, ...driverDoc.data() });
            } else {
                setSelectedDriverProfile(null);
            }

            // 2. Sürücüye ait değerlendirmeleri çek
            const qReviews = query(collection(db, 'Reviews'), where('driverId', '==', driverId));
            const reviewSnap = await getDocs(qReviews);
            const rData: any[] = [];
            reviewSnap.forEach(d => rData.push({ id: d.id, ...d.data() }));

            // Yeniden eskiye sırala
            rData.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
            setDriverReviews(rData);

        } catch (error) {
            console.error("Sürücü profili çekilirken hata:", error);
            Alert.alert("Hata", "Sürücü bilgileri alınamadı.");
        } finally {
            setLoadingDriver(false);
        }
    };

    // Sekmelerin Render Fonksiyonları
    const renderAra = () => (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionTitle}>🔍 Yolculuk Ara</Text>

            <View style={styles.card}>
                <Text style={styles.label}>Nereden</Text>
                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={true} style={styles.verticalCityScroll}>
                    {cities.map((city) => (
                        <TouchableOpacity
                            key={`origin-${city}`}
                            style={[styles.cityRow, searchOrigin === city && styles.activeCityRow]}
                            onPress={() => setSearchOrigin(city)}
                            activeOpacity={0.7}
                        >
                            <Text style={[styles.cityRowText, searchOrigin === city && styles.activeCityRowText]}>{city}</Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>

                <Text style={styles.label}>Nereye</Text>
                <ScrollView nestedScrollEnabled showsVerticalScrollIndicator={true} style={styles.verticalCityScroll}>
                    {cities.map((city) => (
                        <TouchableOpacity
                            key={`dest-${city}`}
                            style={[styles.cityRow, searchDestination === city && styles.activeCityRow]}
                            onPress={() => setSearchDestination(city)}
                            activeOpacity={0.7}
                        >
                            <Text style={[styles.cityRowText, searchDestination === city && styles.activeCityRowText]}>{city}</Text>
                        </TouchableOpacity>
                    ))}
                </ScrollView>

                <View style={[styles.row, { justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }]}>
                    <Text style={[styles.label, { marginBottom: 0 }]}>Tarih Filtresi</Text>
                    <TouchableOpacity
                        onPress={() => setFilterByDate(!filterByDate)}
                        activeOpacity={0.8}
                        style={{
                            paddingHorizontal: 10,
                            paddingVertical: 4,
                            borderRadius: 8,
                            backgroundColor: filterByDate ? 'rgba(255, 152, 0, 0.15)' : '#333333',
                            borderWidth: 1,
                            borderColor: filterByDate ? '#FF9800' : '#555555',
                        }}
                    >
                        <Text style={{ color: filterByDate ? '#FF9800' : '#AAAAAA', fontSize: 12, fontWeight: 'bold' }}>
                            {filterByDate ? '✓ Seçili Tarih' : 'Tüm Tarihler'}
                        </Text>
                    </TouchableOpacity>
                </View>
                {filterByDate && (
                    <TouchableOpacity
                        style={styles.input}
                        onPress={() => setShowDatePicker(true)}
                        activeOpacity={0.8}
                    >
                        <Text style={{ color: '#FFFFFF', fontSize: 16 }}>
                            {`${searchDate.getDate().toString().padStart(2, '0')}/${(searchDate.getMonth() + 1).toString().padStart(2, '0')}/${searchDate.getFullYear()}`}
                        </Text>
                    </TouchableOpacity>
                )}
                {showDatePicker && filterByDate && (
                    <DateTimePicker
                        value={searchDate}
                        mode="date"
                        display="default"
                        onChange={(event, selectedDate) => {
                            setShowDatePicker(false);
                            if (selectedDate) setSearchDate(selectedDate);
                        }}
                    />
                )}

                <AStarComparisonCard origin={searchOrigin} destination={searchDestination} />

                <TouchableOpacity style={styles.primaryButton} onPress={handleSearch} activeOpacity={0.8} disabled={loading}>
                    {loading ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.primaryButtonText}>Seferleri Bul 🚀</Text>}
                </TouchableOpacity>
            </View>

            {searchResults.length > 0 && <Text style={styles.subTitle}>Arama Sonuçları ({searchResults.length})</Text>}

            {searchResults.map((trip) => (
                <View key={trip.id} style={styles.tripCard}>
                    <View style={styles.tripHeader}>
                        <View style={{ flex: 1, marginRight: 8 }}>
                            <Text style={styles.tripRoute}>
                                {trip.passengerOrigin || trip.origin} ➔ {trip.passengerDestination || trip.destination}
                            </Text>
                            {trip.isSegment && (
                                <Text style={{ color: '#FF9800', fontSize: 12, marginBottom: 2 }}>
                                    🛣️ Ana Sefer: {trip.fullOrigin} ➔ {trip.fullDestination}
                                </Text>
                            )}
                            <Text style={styles.tripTime}>
                                📅 {trip.date} - 🕒 {trip.time} • 💺 {trip.availableSeats ?? 3} Boş
                            </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                            {trip.shapleyBreakdown && trip.shapleyBreakdown.discountTL > 0 && (
                                <Text style={{ color: '#888888', fontSize: 13, textDecorationLine: 'line-through' }}>
                                    ₺ {trip.soloPrice}
                                </Text>
                            )}
                            <Text style={styles.tripPrice}>₺ {trip.price}</Text>
                        </View>
                    </View>

                    {trip.shapleyBreakdown && trip.shapleyBreakdown.discountTL > 0 ? (
                        <View style={{ backgroundColor: 'rgba(76, 175, 80, 0.14)', borderRadius: 10, padding: 10, marginBottom: 12, borderWidth: 1, borderColor: 'rgba(76, 175, 80, 0.35)' }}>
                            <Text style={{ color: '#4CAF50', fontSize: 12, fontWeight: 'bold' }}>
                                ⚖️ Shapley Paylaşımlı Yolculuk İndirimi: -%{trip.shapleyBreakdown.discountPercent} (-₺{trip.shapleyBreakdown.discountTL})
                            </Text>
                            <Text style={{ color: '#B0BEC5', fontSize: 11, marginTop: 2 }}>
                                Bu koridoru paylaşan {trip.shapleyBreakdown.overlappingPassengers} ortak yolcu ile marjinal yakıt maliyeti bölüştürüldü.
                            </Text>
                        </View>
                    ) : (
                        <View style={{ backgroundColor: 'rgba(255, 152, 0, 0.08)', borderRadius: 8, paddingVertical: 6, paddingHorizontal: 10, marginBottom: 12 }}>
                            <Text style={{ color: '#FFB74D', fontSize: 11 }}>
                                ⚖️ Shapley Fiyatlandırma Aktif: Ortak yolcu katıldıkça koridor maliyeti otomatik düşer.
                            </Text>
                        </View>
                    )}

                    <TouchableOpacity
                        style={styles.driverInfoContainer}
                        activeOpacity={0.7}
                        onPress={() => fetchDriverProfile(trip.driverId)}
                    >
                        <View style={styles.driverProfileBadge}>
                            <Text style={styles.driverInitials}>
                                {trip.driverName ? trip.driverName.substring(0, 2).toUpperCase() : 'SÜ'}
                            </Text>
                        </View>
                        <View style={styles.driverDetails}>
                            <Text style={styles.driverName}>
                                {trip.driverName || `Sürücü ID: ${trip.driverId.substring(0, 5)}...`}{' '}
                                <Text style={{ fontSize: 12, color: '#4CAF50' }}>(İncele)</Text>
                            </Text>
                            <Text style={styles.driverRating}>Araç Tipi: {trip.vehicleType}</Text>
                        </View>
                    </TouchableOpacity>

                    <TouchableOpacity style={styles.secondaryButton} activeOpacity={0.8} onPress={() => handleReservation(trip)}>
                        <Text style={styles.secondaryButtonText}>Rezervasyon Yap</Text>
                    </TouchableOpacity>
                </View>
            ))}
        </ScrollView>
    );

    const renderBiletlerim = () => (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionTitle}>🎫 Biletlerim & Rezervasyonlar</Text>

            {myReservations.length === 0 ? (
                <Text style={{ color: '#AAAAAA' }}>Henüz bir biletiniz veya rezervasyonunuz bulunmuyor.</Text>
            ) : (
                myReservations.map((res) => {
                    const liveTripStatus = tripStatuses[res.tripId] || res.liveTripStatus;
                    const effectiveStatus = liveTripStatus === 'İptal Edildi' ? 'Sefer İptal Edildi' : res.status;

                    return (
                    <View key={res.id} style={[styles.card, res.status === 'Onaylandı' && liveTripStatus !== 'İptal Edildi' ? styles.ticketCard : {}]}>
                        <View style={styles.ticketHeader}>
                            <Text style={styles.ticketRoute}>{res.tripInfo?.origin} ➔ {res.tripInfo?.destination}</Text>
                            <Text style={[
                                effectiveStatus === 'Onaylandı' ? styles.statusApproved :
                                    effectiveStatus === 'Bekliyor' ? styles.statusPending :
                                        { color: '#F44336', fontWeight: 'bold' }
                            ]}>
                                {effectiveStatus}
                            </Text>
                        </View>

                        <Text style={styles.tripTime}>📅 {res.tripInfo?.date} - 🕒 {res.tripInfo?.time} | ₺ {res.tripInfo?.price}</Text>

                        {(res.status === 'Bekliyor' || res.status === 'Onaylandı') &&
                            liveTripStatus !== 'İptal Edildi' && (
                                <TouchableOpacity
                                    style={{
                                        marginTop: 12,
                                        paddingVertical: 10,
                                        borderRadius: 10,
                                        backgroundColor: 'rgba(30, 136, 229, 0.16)',
                                        borderWidth: 1,
                                        borderColor: '#42A5F5',
                                        alignItems: 'center',
                                    }}
                                    activeOpacity={0.8}
                                    onPress={() =>
                                        setChatTarget({
                                            channelId: `res_${res.id}`,
                                            title: `${res.tripInfo?.origin} ➔ ${res.tripInfo?.destination} (${res.tripInfo?.date || ''})`,
                                            peerName: 'Sefer Sürücüsü',
                                            currentUserRole: 'passenger',
                                            currentUserName: userData?.fullName || 'Yolcu',
                                        })
                                    }
                                >
                                    <Text style={{ color: '#64B5F6', fontWeight: 'bold', fontSize: 13 }}>
                                        💬 Sürücüyle Canlı Mesajlaş
                                    </Text>
                                </TouchableOpacity>
                            )}

                        {/* Canlı sefer durumu "Tamamlandı" ise ve rezervasyon Onaylandı ise değerlendirme butonu göster */}
                        {res.status === 'Onaylandı' && liveTripStatus === 'Tamamlandı' && !res.isReviewed && (
                            <TouchableOpacity
                                style={[styles.primaryButton, { marginTop: 12, backgroundColor: '#4CAF50' }]}
                                activeOpacity={0.8}
                                onPress={() => {
                                    setSelectedReservationForRating(res);
                                    setIsRatingModalVisible(true);
                                }}
                            >
                                <Text style={styles.primaryButtonText}>Değerlendir & Yorum Yap ⭐</Text>
                            </TouchableOpacity>
                        )}

                        {res.status === 'Onaylandı' && liveTripStatus === 'Tamamlandı' && res.isReviewed && (
                            <View style={{ marginTop: 12, padding: 8, backgroundColor: 'rgba(76, 175, 80, 0.2)', borderRadius: 8, alignItems: 'center' }}>
                                <Text style={{ color: '#4CAF50', fontWeight: 'bold' }}>Değerlendirildi ⭐</Text>
                            </View>
                        )}

                        {liveTripStatus !== 'Tamamlandı' && liveTripStatus !== 'İptal Edildi' && res.status !== 'İptal Edildi' && res.status !== 'Reddedildi' && (
                            <TouchableOpacity
                                style={[styles.dangerButtonOutline, { marginTop: 12 }]}
                                activeOpacity={0.8}
                                onPress={() => cancelReservation(res)}
                            >
                                <Text style={styles.dangerButtonText}>İptal Et</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                    );
                })
            )}
        </ScrollView>
    );

    const renderHarita = () => (
        <View style={{ flex: 1 }}>
            {/* Üst Akıllı Eşleştirme (Hungarian / Min-Cost) Araç Çubuğu */}
            {!currentInstantRide && (
                <View style={styles.smartMatchTopBar}>
                    <TouchableOpacity
                        style={styles.smartMatchBtn}
                        onPress={handleSmartHungarianMatch}
                        activeOpacity={0.85}
                    >
                        <Text style={styles.smartMatchBtnText}>⚡ Akıllı Eşleştir (Macar Alg.)</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[
                            styles.demoFleetBtn,
                            demoFleetEnabled && styles.demoFleetBtnActive,
                        ]}
                        onPress={() => {
                            setDemoFleetEnabled(!demoFleetEnabled);
                            setSelectedMapDriver(null);
                            setMatchingSummary(null);
                        }}
                        activeOpacity={0.85}
                    >
                        <Text
                            style={[
                                styles.demoFleetBtnText,
                                demoFleetEnabled && { color: '#4CAF50' },
                            ]}
                        >
                            {demoFleetEnabled ? '✓ Demo Filo (4)' : '🧪 Demo Filo'}
                        </Text>
                    </TouchableOpacity>
                </View>
            )}

            {passengerLocation || demoFleetEnabled ? (
                <MapView
                    style={{ flex: 1 }}
                    initialRegion={{
                        latitude: baseCoord.latitude,
                        longitude: baseCoord.longitude,
                        latitudeDelta: 0.06,
                        longitudeDelta: 0.06,
                    }}
                    showsUserLocation={true}
                    onPress={(e) => {
                        if (currentInstantRide) return;
                        const coord = e.nativeEvent.coordinate;
                        setMapDestinationCoord(coord);
                        if (!mapDestination) {
                            setMapDestination('Haritada Seçilen Nokta');
                        }
                    }}
                >
                    {/* Demo modunda konum izni yoksa merkez yolcu pini göster */}
                    {!passengerLocation && (
                        <Marker coordinate={baseCoord} title="Sizin Konumunuz">
                            <Text style={{ fontSize: 28 }}>🚶</Text>
                        </Marker>
                    )}

                    {/* Seçilen Hedef Noktası ve Yolcu -> Hedef OSRM Polyline */}
                    {mapDestinationCoord && passengerDestGeometry.coordinates.length >= 2 && (
                        <>
                            <Polyline
                                coordinates={passengerDestGeometry.coordinates}
                                strokeColor="#FF9800"
                                strokeWidth={3.5}
                                lineDashPattern={[8, 5]}
                            />
                            <Marker
                                coordinate={mapDestinationCoord}
                                title={mapDestination || 'Seçilen Hedef'}
                                description={`Tahmini Mesafe: ${dynamicInstantQuote.distanceKm} km`}
                            >
                                <Text style={{ fontSize: 28 }}>🏁</Text>
                            </Marker>
                        </>
                    )}

                    {/* Eşleşen Sürücü -> Yolcu OSRM Erişim Polyline & Canlı Yaklaşan Araç */}
                    {driverApproachGeometry.coordinates.length >= 2 && (
                        <Polyline
                            coordinates={
                                approachProgress > 0 &&
                                liveApproachState.remainingCoordinates.length >= 2
                                    ? liveApproachState.remainingCoordinates
                                    : driverApproachGeometry.coordinates
                            }
                            strokeColor="#00E676"
                            strokeWidth={4.5}
                        />
                    )}

                    {approachProgress > 0 && (
                        <Marker
                            coordinate={liveApproachState.position}
                            title="Yaklaşan Sürücü"
                            description={
                                approachProgress >= 1
                                    ? 'Buluşma Noktasına Ulaştı!'
                                    : `Kalan Mesafe: ${liveApproachState.remainingKm} km`
                            }
                        >
                            <View style={[styles.driverMapPin, styles.driverMapPinSelected]}>
                                <Text style={{ fontSize: 22 }}>🚙</Text>
                            </View>
                        </Marker>
                    )}

                    {displayedMapDrivers.map((driver) => {
                        const isSelected = selectedMapDriver?.driverId === driver.driverId;
                        if (isSelected && approachProgress > 0) return null;
                        return (
                            <Marker
                                key={driver.driverId}
                                coordinate={{
                                    latitude: driver.latitude,
                                    longitude: driver.longitude,
                                }}
                                title={driver.fullName}
                                description={`${driver.vehicleType} - ⭐ ${driver.rating}`}
                                onPress={() => {
                                    setSelectedMapDriver(driver);
                                    setMatchingSummary(null);
                                }}
                            >
                                <View
                                    style={[
                                        styles.driverMapPin,
                                        isSelected && styles.driverMapPinSelected,
                                    ]}
                                >
                                    <Text style={{ fontSize: 22 }}>🚗</Text>
                                </View>
                            </Marker>
                        );
                    })}
                </MapView>
            ) : (
                <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24 }}>
                    <ActivityIndicator size="large" color="#FF9800" />
                    <Text style={{ color: '#FFF', marginTop: 10 }}>Konum Bekleniyor...</Text>
                    <Text style={{ color: '#AAAAAA', fontSize: 12, textAlign: 'center', marginTop: 6 }}>
                        GPS kapalıysa üstteki "🧪 Demo Filo" butonuyla harita ve Macar algoritmasını hemen test edebilirsiniz.
                    </Text>
                </View>
            )}

            {/* Anlık Sürüş Durumu Kutusu + Canlı Sohbet & ETA Yaklaşım Simülasyonu */}
            {currentInstantRide && (
                <View style={styles.rideStatusOverlay}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={styles.rideStatusTitle}>Anlık Sürüş Durumu</Text>
                        <Text style={{ color: '#00E676', fontWeight: 'bold', fontSize: 12 }}>
                            {approachProgress >= 1
                                ? '📍 Sürücü Konumda!'
                                : `ETA: ~${Math.max(1, Math.round((liveApproachState.remainingKm / 34) * 60))} dk (${liveApproachState.remainingKm} km)`}
                        </Text>
                    </View>
                    <Text style={{ color: '#FFF', marginBottom: 4 }}>
                        Durum:
                        <Text style={{ fontWeight: 'bold', color: currentInstantRide.status === 'accepted' ? '#4CAF50' : '#FF9800' }}>
                            {currentInstantRide.status === 'pending' ? ' Bekleniyor' : ' Sürücü Geliyor!'}
                        </Text>
                    </Text>
                    <Text style={{ color: '#AAAAAA', marginBottom: 10 }}>
                        Hedef: {currentInstantRide.destination} •{' '}
                        {driverApproachGeometry.source === 'osrm' ? 'OSRM Sokak Ağı' : 'Koridor'}
                    </Text>

                    <View style={{ flexDirection: 'row', gap: 8 }}>
                        <TouchableOpacity
                            style={{
                                flex: 1,
                                paddingVertical: 9,
                                borderRadius: 10,
                                backgroundColor: 'rgba(30, 136, 229, 0.18)',
                                borderWidth: 1,
                                borderColor: '#42A5F5',
                                alignItems: 'center',
                            }}
                            onPress={() =>
                                setChatTarget({
                                    channelId: `instant_${currentInstantRide.id}`,
                                    title: `Anlık Sürüş: ${currentInstantRide.destination}`,
                                    peerName: 'Sürücü',
                                    currentUserRole: 'passenger',
                                    currentUserName: userData?.fullName || 'Yolcu',
                                })
                            }
                        >
                            <Text style={{ color: '#64B5F6', fontWeight: 'bold', fontSize: 12 }}>
                                💬 Sürücüye Yaz
                            </Text>
                        </TouchableOpacity>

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
                                {approachSimRunning ? '⏸ Durdur' : '▶ Canlı Yaklaşım'}
                            </Text>
                        </TouchableOpacity>
                    </View>

                    {currentInstantRide.status === 'pending' && (
                        <TouchableOpacity
                            style={[styles.dangerButtonOutline, { marginTop: 10, paddingVertical: 8 }]}
                            onPress={async () => {
                                try {
                                    await updateDoc(doc(db, 'InstantRides', currentInstantRide.id), {
                                        status: 'cancelled',
                                        updatedAt: new Date().toISOString()
                                    });
                                } catch (err) {
                                    console.error('Anlık sürüş iptal hatası:', err);
                                }
                            }}
                        >
                            <Text style={styles.dangerButtonText}>Çağrıyı İptal Et</Text>
                        </TouchableOpacity>
                    )}
                </View>
            )}

            {/* Sürücü Seçildiğinde Çıkan Seçenek Kutusu */}
            {selectedMapDriver && !currentInstantRide && (
                <View style={styles.mapActionOverlay}>
                    {matchingSummary && (
                        <View style={styles.matchingBanner}>
                            <Text style={styles.matchingBannerText}>{matchingSummary}</Text>
                        </View>
                    )}

                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: '#FFF', fontSize: 17, fontWeight: 'bold' }}>
                                Sürücü: {selectedMapDriver.fullName}
                            </Text>
                            <Text style={{ color: '#AAAAAA', fontSize: 12 }}>
                                {selectedMapDriver.vehicleType} | {selectedMapDriver.rating}⭐ •{' '}
                                {driverApproachGeometry.source === 'osrm' ? '🛣️ OSRM' : '🛣️ Koridor'} •{' '}
                                {approachProgress >= 1
                                    ? '📍 Konuma Ulaştı!'
                                    : approachProgress > 0
                                      ? `Yaklaşım ETA: ~${Math.max(1, Math.round((liveApproachState.remainingKm / 34) * 60))} dk (${liveApproachState.remainingKm} km)`
                                      : `Rota: ~${dynamicInstantQuote.distanceKm} km (${dynamicInstantQuote.estimatedMinutes} dk)`}
                            </Text>
                        </View>
                        <Text style={{ color: '#00E676', fontSize: 22, fontWeight: 'bold' }}>
                            ₺{dynamicInstantQuote.fareTL}
                        </Text>
                    </View>

                    {driverApproachGeometry.coordinates.length >= 2 && (
                        <TouchableOpacity
                            style={{
                                marginBottom: 10,
                                paddingVertical: 7,
                                borderRadius: 8,
                                backgroundColor: 'rgba(0, 230, 118, 0.14)',
                                borderWidth: 1,
                                borderColor: 'rgba(0, 230, 118, 0.5)',
                                alignItems: 'center',
                            }}
                            onPress={() => {
                                if (!approachSimRunning && approachProgress >= 1) {
                                    setApproachProgress(0);
                                }
                                setApproachSimRunning((prev) => !prev);
                            }}
                        >
                            <Text style={{ color: '#00E676', fontSize: 12, fontWeight: 'bold' }}>
                                {approachSimRunning
                                    ? '⏸ Canlı Araç Yaklaşım Simülasyonunu Durdur'
                                    : approachProgress >= 1
                                      ? '↻ Yaklaşım Simülasyonunu Tekrar Oynat'
                                      : '▶ Sürücü Yaklaşım & Canlı ETA Simülasyonunu Başlat'}
                            </Text>
                        </TouchableOpacity>
                    )}

                    {/* Hızlı Hedef Seçim Çipleri (veya Haritaya Dokunarak Seçim) */}
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
                        {[
                            { label: 'Merkez Meydan', dLat: 0.016, dLng: 0.014 },
                            { label: 'Üniversite Kampüsü', dLat: 0.031, dLng: -0.022 },
                            { label: 'Teknokent', dLat: -0.024, dLng: 0.028 },
                            { label: 'Otogar / Gar', dLat: 0.045, dLng: 0.035 },
                        ].map((preset) => (
                            <TouchableOpacity
                                key={preset.label}
                                style={[
                                    styles.quickDestChip,
                                    mapDestination === preset.label && styles.quickDestChipActive,
                                ]}
                                onPress={() => {
                                    setMapDestination(preset.label);
                                    setMapDestinationCoord({
                                        latitude: baseCoord.latitude + preset.dLat,
                                        longitude: baseCoord.longitude + preset.dLng,
                                    });
                                }}
                            >
                                <Text
                                    style={[
                                        styles.quickDestChipText,
                                        mapDestination === preset.label && { color: '#FF9800' },
                                    ]}
                                >
                                    📍 {preset.label}
                                </Text>
                            </TouchableOpacity>
                        ))}
                    </ScrollView>

                    <View style={styles.inputContainer}>
                        <Text style={styles.inputLabel}>Hedef Adres (veya haritaya dokunun)</Text>
                        <TextInput
                            style={[styles.input, { marginBottom: 4 }]}
                            value={mapDestination}
                            onChangeText={setMapDestination}
                            placeholder="Örn: Kadıköy Meydan"
                            placeholderTextColor="#AAAAAA"
                        />
                    </View>

                    <View style={{ flexDirection: 'row', gap: 10 }}>
                        <TouchableOpacity
                            style={[styles.secondaryButton, { flex: 1 }]}
                            onPress={() => {
                                setSelectedMapDriver(null);
                                setMatchingSummary(null);
                            }}
                        >
                            <Text style={styles.secondaryButtonText}>İptal</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[styles.primaryButton, { flex: 1, marginTop: 0 }]}
                            onPress={handleRequestInstantRide}
                            disabled={loading || !mapDestination}
                        >
                            <Text style={styles.primaryButtonText}>
                                {loading ? '...' : `Çağır (₺${dynamicInstantQuote.fareTL})`}
                            </Text>
                        </TouchableOpacity>
                    </View>
                </View>
            )}
        </View>
    );

    const handleTopUpWallet = async (amountToAdd: number) => {
        const user = auth.currentUser;
        if (!user) return;
        if (isNaN(amountToAdd) || amountToAdd <= 0 || amountToAdd > 50000) {
            Alert.alert('Geçersiz Tutar', 'Lütfen 1 TL ile 50.000 TL arasında bir tutar girin.');
            return;
        }

        setProcessingTopUp(true);
        try {
            const currentBalance = Number(userData?.walletBalance ?? 0);
            const newBalance = currentBalance + amountToAdd;

            await updateDoc(doc(db, 'Users', user.uid), {
                walletBalance: newBalance,
            });

            await addDoc(collection(db, 'WalletTransactions'), {
                userId: user.uid,
                type: 'credit',
                title: 'Cüzdan Bakiye Yükleme (Kart)',
                amount: amountToAdd,
                createdAt: new Date().toISOString(),
            });

            setShowTopUpPanel(false);
            Alert.alert('Başarılı', `₺${amountToAdd.toLocaleString('tr-TR')} bakiyenize eklendi.`);
        } catch (err: any) {
            console.error('Bakiye yükleme hatası:', err);
            Alert.alert('Hata', 'Bakiye yüklenemedi: ' + err.message);
        } finally {
            setProcessingTopUp(false);
        }
    };

    const renderCuzdan = () => {
        const liveBalance = Number(userData?.walletBalance ?? 0);

        // Eğer WalletTransactions boşsa onaylı rezervasyonlardan geçmiş özeti türet
        const displayTransactions =
            walletTransactions.length > 0
                ? walletTransactions
                : myReservations
                      .filter((r) => r.status === 'Onaylandı')
                      .map((r) => ({
                          id: `res-${r.id}`,
                          type: 'debit',
                          title: `Bilet: ${r.tripInfo?.origin} ➔ ${r.tripInfo?.destination}`,
                          amount: Number(r.tripInfo?.price || 0),
                          createdAt: r.createdAt,
                      }));

        return (
            <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
                <Text style={styles.sectionTitle}>💳 Cüzdanım</Text>

                <View style={styles.walletCard}>
                    <Text style={styles.walletLabel}>Mevcut Firestore Bakiyesi</Text>
                    <Text style={styles.walletBalance}>
                        ₺ {liveBalance.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </Text>
                    <TouchableOpacity
                        style={styles.addMoneyButton}
                        activeOpacity={0.8}
                        onPress={() => setShowTopUpPanel(!showTopUpPanel)}
                    >
                        <Text style={styles.addMoneyText}>
                            {showTopUpPanel ? '✕ Paneli Kapat' : '+ Bakiye Yükle'}
                        </Text>
                    </TouchableOpacity>
                </View>

                {showTopUpPanel && (
                    <View style={styles.card}>
                        <Text style={styles.subTitle}>Hızlı Bakiye Yükle</Text>
                        <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }}>
                            {[250, 500, 1000].map((preset) => (
                                <TouchableOpacity
                                    key={`topup-${preset}`}
                                    style={[
                                        styles.secondaryButton,
                                        { flex: 1, paddingVertical: 10 },
                                        customTopUpAmount === String(preset) && {
                                            backgroundColor: 'rgba(255, 152, 0, 0.25)',
                                        },
                                    ]}
                                    onPress={() => setCustomTopUpAmount(String(preset))}
                                >
                                    <Text style={styles.secondaryButtonText}>+₺{preset}</Text>
                                </TouchableOpacity>
                            ))}
                        </View>

                        <Text style={styles.label}>Özel Tutar (TL)</Text>
                        <TextInput
                            style={styles.input}
                            keyboardType="numeric"
                            value={customTopUpAmount}
                            onChangeText={setCustomTopUpAmount}
                            placeholder="Örn: 500"
                            placeholderTextColor="#AAAAAA"
                        />

                        <TouchableOpacity
                            style={styles.primaryButton}
                            onPress={() => handleTopUpWallet(Number(customTopUpAmount))}
                            disabled={processingTopUp}
                        >
                            {processingTopUp ? (
                                <ActivityIndicator color="#FFFFFF" />
                            ) : (
                                <Text style={styles.primaryButtonText}>
                                    ₺{customTopUpAmount || '0'} Yüklemeyi Onayla
                                </Text>
                            )}
                        </TouchableOpacity>
                    </View>
                )}

                <Text style={styles.subTitle}>Son İşlemler ({displayTransactions.length})</Text>
                <View style={styles.card}>
                    {displayTransactions.length === 0 ? (
                        <Text style={{ color: '#AAAAAA' }}>
                            Henüz cüzdan hareketiniz bulunmuyor. Üstteki "+ Bakiye Yükle" butonuyla bakiye ekleyebilirsiniz.
                        </Text>
                    ) : (
                        displayTransactions.map((tx) => {
                            const isCredit = tx.type === 'credit';
                            return (
                                <View key={tx.id} style={styles.historyItem}>
                                    <View style={{ flex: 1, marginRight: 10 }}>
                                        <Text style={styles.historyTitle}>{tx.title}</Text>
                                        <Text style={styles.historyDate}>
                                            {tx.createdAt
                                                ? new Date(tx.createdAt).toLocaleString('tr-TR')
                                                : '-'}
                                        </Text>
                                    </View>
                                    <Text
                                        style={
                                            isCredit
                                                ? styles.historyAmountPositive
                                                : styles.historyAmountNegative
                                        }
                                    >
                                        {isCredit ? '+' : '-'} ₺{Number(tx.amount || 0).toLocaleString('tr-TR')}
                                    </Text>
                                </View>
                            );
                        })
                    )}
                </View>
            </ScrollView>
        );
    };

    const renderProfil = () => (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionTitle}>👤 Yolcu Profili</Text>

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
                    <Text style={{ color: '#FF9800', fontWeight: 'bold' }}>{userData ? userData.role : 'Yolcu'}</Text>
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
                <Text style={styles.headerTitle}>Yolcu Paneli</Text>
                <TouchableOpacity style={styles.profileBadge} onPress={() => setActiveTab('Profil')} activeOpacity={0.8}>
                    <Text style={styles.profileInitials}>
                        {userData ? userData.fullName?.substring(0, 2).toUpperCase() : 'US'}
                    </Text>
                </TouchableOpacity>
            </View>

            {/* İçerik Alanı */}
            <View style={styles.contentArea}>
                {activeTab === 'Ara' && renderAra()}
                {activeTab === 'Biletlerim' && renderBiletlerim()}
                {activeTab === 'Harita' && renderHarita()}
                {activeTab === 'Cuzdan' && renderCuzdan()}
                {activeTab === 'Profil' && renderProfil()}
            </View>

            {/* Değerlendirme Modalı */}
            <Modal
                transparent={true}
                visible={isRatingModalVisible}
                animationType="fade"
                onRequestClose={() => setIsRatingModalVisible(false)}
            >
                <View style={styles.modalOverlay}>
                    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.modalContent}>
                        <Text style={styles.modalTitle}>Sürücüyü Değerlendir</Text>

                        <View style={styles.starsContainer}>
                            {[1, 2, 3, 4, 5].map((star) => (
                                <TouchableOpacity key={star} onPress={() => setRatingValue(star)}>
                                    <Text style={[styles.starIcon, { color: star <= ratingValue ? '#FFC107' : '#555555' }]}>
                                        ★
                                    </Text>
                                </TouchableOpacity>
                            ))}
                        </View>
                        <Text style={styles.ratingLabel}>{ratingValue} Yıldız</Text>

                        <TextInput
                            style={styles.reviewInput}
                            placeholder="Yolculuk nasıldı? (İsteğe bağlı)"
                            placeholderTextColor="#AAAAAA"
                            multiline
                            numberOfLines={4}
                            value={reviewText}
                            onChangeText={setReviewText}
                        />

                        <View style={styles.modalButtons}>
                            <TouchableOpacity
                                style={[styles.secondaryButton, { flex: 1, marginRight: 8 }]}
                                onPress={() => setIsRatingModalVisible(false)}
                            >
                                <Text style={styles.secondaryButtonText}>İptal</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                                style={[styles.primaryButton, { flex: 1, marginLeft: 8 }]}
                                onPress={submitReview}
                                disabled={submittingReview}
                            >
                                {submittingReview ? <ActivityIndicator color="#FFF" /> : <Text style={styles.primaryButtonText}>Gönder</Text>}
                            </TouchableOpacity>
                        </View>
                    </KeyboardAvoidingView>
                </View>
            </Modal>

            {/* Sürücü Bilgileri Modalı */}
            <Modal
                transparent={true}
                visible={isDriverModalVisible}
                animationType="slide"
                onRequestClose={() => setIsDriverModalVisible(false)}
            >
                <View style={styles.modalOverlay}>
                    <View style={[styles.modalContent, { maxHeight: '80%', padding: 0, overflow: 'hidden' }]}>
                        {loadingDriver ? (
                            <View style={{ padding: 40 }}>
                                <ActivityIndicator size="large" color="#FF9800" />
                                <Text style={{ color: '#FFF', marginTop: 10 }}>Sürücü bilgileri yükleniyor...</Text>
                            </View>
                        ) : selectedDriverProfile && (
                            <ScrollView style={{ width: '100%' }} contentContainerStyle={{ padding: 20 }}>
                                <View style={{ alignItems: 'center', marginBottom: 20 }}>
                                    <View style={[styles.driverProfileBadge, { width: 64, height: 64, borderRadius: 32 }]}>
                                        <Text style={[styles.driverInitials, { fontSize: 28 }]}>
                                            {selectedDriverProfile.fullName?.substring(0, 2).toUpperCase() || 'SÜ'}
                                        </Text>
                                    </View>
                                    <Text style={{ color: '#FFF', fontSize: 22, fontWeight: 'bold', marginTop: 12 }}>
                                        {selectedDriverProfile.fullName}
                                    </Text>
                                    <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 8 }}>
                                        <Text style={{ color: '#FFC107', fontSize: 18, marginRight: 4 }}>⭐</Text>
                                        <Text style={{ color: '#FFF', fontSize: 16, fontWeight: 'bold' }}>
                                            {driverReviews.length > 0 ? (driverReviews.reduce((acc, curr) => acc + curr.rating, 0) / driverReviews.length).toFixed(1) : '5.0'}
                                        </Text>
                                        <Text style={{ color: '#AAAAAA', fontSize: 14, marginLeft: 8 }}>
                                            ({driverReviews.length} Değerlendirme)
                                        </Text>
                                    </View>
                                </View>

                                <View style={{ backgroundColor: '#2A2A2A', borderRadius: 8, padding: 16, marginBottom: 20 }}>
                                    <Text style={{ color: '#FFF', fontSize: 16, fontWeight: 'bold', marginBottom: 10 }}>Son Yorumlar</Text>
                                    {driverReviews.length === 0 ? (
                                        <Text style={{ color: '#AAAAAA' }}>Henüz değerlendirme yok.</Text>
                                    ) : (
                                        driverReviews.slice(0, 5).map(rev => (
                                            <View key={rev.id} style={{ borderBottomWidth: 1, borderBottomColor: '#333', paddingVertical: 10 }}>
                                                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
                                                    <Text style={{ color: '#FFF', fontWeight: 'bold', fontSize: 14 }}>{rev.passengerName}</Text>
                                                    <Text style={{ color: '#FFC107', fontSize: 12 }}>
                                                        {[...Array(5)].map((_, i) => (i < rev.rating ? '★' : '☆')).join('')}
                                                    </Text>
                                                </View>
                                                {rev.comment ? (
                                                    <Text style={{ color: '#AAAAAA', fontStyle: 'italic', fontSize: 13, marginBottom: 4 }}>"{rev.comment}"</Text>
                                                ) : null}
                                                <Text style={{ color: '#666', fontSize: 11 }}>
                                                    {new Date(rev.createdAt).toLocaleDateString('tr-TR')}
                                                </Text>
                                            </View>
                                        ))
                                    )}
                                </View>

                                <TouchableOpacity
                                    style={styles.primaryButton}
                                    activeOpacity={0.8}
                                    onPress={() => setIsDriverModalVisible(false)}
                                >
                                    <Text style={styles.primaryButtonText}>Kapat</Text>
                                </TouchableOpacity>
                            </ScrollView>
                        )}
                    </View>
                </View>
            </Modal>

            <RideChatModal
                visible={!!chatTarget}
                target={chatTarget}
                onClose={() => setChatTarget(null)}
            />

            {/* Alt Menü (Bottom Navigation) */}
            <View style={styles.bottomNav}>
                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('Ara')}
                    activeOpacity={0.8}
                >
                    <Text style={[styles.navIcon, activeTab === 'Ara' && styles.activeNavIcon]}>🔍</Text>
                    <Text style={[styles.navText, activeTab === 'Ara' && styles.activeNavText]}>Ara</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('Harita')}
                    activeOpacity={0.8}
                >
                    <Text style={[styles.navIcon, activeTab === 'Harita' && styles.activeNavIcon]}>🗺️</Text>
                    <Text style={[styles.navText, activeTab === 'Harita' && styles.activeNavText]}>Harita</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('Biletlerim')}
                    activeOpacity={0.8}
                >
                    <Text style={[styles.navIcon, activeTab === 'Biletlerim' && styles.activeNavIcon]}>🎫</Text>
                    <Text style={[styles.navText, activeTab === 'Biletlerim' && styles.activeNavText]}>Biletlerim</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('Cuzdan')}
                    activeOpacity={0.8}
                >
                    <Text style={[styles.navIcon, activeTab === 'Cuzdan' && styles.activeNavIcon]}>💳</Text>
                    <Text style={[styles.navText, activeTab === 'Cuzdan' && styles.activeNavText]}>Cüzdan</Text>
                </TouchableOpacity>

                <TouchableOpacity
                    style={styles.navItem}
                    onPress={() => setActiveTab('Profil')}
                    activeOpacity={0.8}
                >
                    <Text style={[styles.navIcon, activeTab === 'Profil' && styles.activeNavIcon]}>👤</Text>
                    <Text style={[styles.navText, activeTab === 'Profil' && styles.activeNavText]}>Profil</Text>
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
        paddingTop: 40,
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
        marginVertical: 10,
        marginBottom: 20,
    },
    subTitle: {
        color: '#FFFFFF',
        fontSize: 18,
        fontWeight: '600',
        marginTop: 10,
        marginBottom: 16,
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
    primaryButton: {
        backgroundColor: '#FF9800',
        paddingVertical: 16,
        borderRadius: 12,
        alignItems: 'center',
        shadowColor: '#FF9800',
        shadowOpacity: 0.3,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 4 },
        elevation: 4,
        marginTop: 8,
    },
    primaryButtonText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: 'bold',
    },
    tripCard: {
        backgroundColor: '#1E1E1E',
        borderRadius: 16,
        padding: 20,
        marginBottom: 16,
        borderLeftWidth: 4,
        borderLeftColor: '#FF9800',
    },
    tripHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'flex-start',
        marginBottom: 16,
    },
    tripRoute: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#FFFFFF',
        marginBottom: 4,
    },
    tripTime: {
        color: '#AAAAAA',
        fontSize: 14,
    },
    tripPrice: {
        fontSize: 20,
        fontWeight: 'bold',
        color: '#4CAF50',
    },
    driverInfoContainer: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 16,
        backgroundColor: '#2A2A2A',
        padding: 12,
        borderRadius: 12,
    },
    driverProfileBadge: {
        backgroundColor: '#333333',
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        marginRight: 12,
    },
    driverInitials: {
        color: '#AAAAAA',
        fontWeight: 'bold',
        fontSize: 16,
    },
    driverDetails: {
        flex: 1,
    },
    driverName: {
        color: '#FFFFFF',
        fontSize: 15,
        fontWeight: '600',
        marginBottom: 2,
    },
    driverRating: {
        color: '#FF9800',
        fontSize: 12,
    },
    secondaryButton: {
        backgroundColor: 'rgba(255, 152, 0, 0.1)',
        borderWidth: 1,
        borderColor: '#FF9800',
        paddingVertical: 14,
        borderRadius: 12,
        alignItems: 'center',
    },
    secondaryButtonText: {
        color: '#FF9800',
        fontWeight: 'bold',
        fontSize: 15,
    },
    ticketCard: {
        borderTopWidth: 4,
        borderTopColor: '#4CAF50',
    },
    ticketHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 16,
    },
    ticketRoute: {
        fontSize: 18,
        fontWeight: 'bold',
        color: '#FFFFFF',
    },
    statusApproved: {
        backgroundColor: 'rgba(76, 175, 80, 0.2)',
        color: '#4CAF50',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        fontSize: 12,
        fontWeight: 'bold',
        overflow: 'hidden',
    },
    statusPending: {
        backgroundColor: 'rgba(255, 152, 0, 0.2)',
        color: '#FF9800',
        paddingHorizontal: 8,
        paddingVertical: 4,
        borderRadius: 6,
        fontSize: 12,
        fontWeight: 'bold',
        overflow: 'hidden',
    },
    ticketDetailsContainer: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        backgroundColor: '#2A2A2A',
        padding: 16,
        borderRadius: 12,
    },
    ticketDetailColumn: {
        alignItems: 'center',
    },
    ticketLabel: {
        color: '#AAAAAA',
        fontSize: 12,
        marginBottom: 4,
    },
    ticketValue: {
        color: '#FFFFFF',
        fontSize: 14,
        fontWeight: 'bold',
    },
    divider: {
        height: 1,
        backgroundColor: '#333333',
        marginVertical: 16,
    },
    ticketFooter: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 16,
    },
    driverNameSmall: {
        color: '#AAAAAA',
        fontSize: 14,
    },
    chatButton: {
        backgroundColor: '#333333',
        paddingHorizontal: 12,
        paddingVertical: 8,
        borderRadius: 8,
    },
    chatButtonText: {
        color: '#FFFFFF',
        fontSize: 13,
        fontWeight: '500',
    },
    dangerButtonOutline: {
        borderWidth: 1,
        borderColor: '#F44336',
        paddingVertical: 12,
        borderRadius: 10,
        alignItems: 'center',
    },
    dangerButtonText: {
        color: '#F44336',
        fontWeight: '600',
    },
    walletCard: {
        backgroundColor: '#FF9800',
        borderRadius: 20,
        padding: 24,
        marginBottom: 24,
        shadowColor: '#FF9800',
        shadowOpacity: 0.4,
        shadowRadius: 10,
        shadowOffset: { width: 0, height: 6 },
        elevation: 8,
    },
    walletLabel: {
        color: 'rgba(255,255,255,0.8)',
        fontSize: 16,
        marginBottom: 8,
    },
    walletBalance: {
        color: '#FFFFFF',
        fontSize: 36,
        fontWeight: 'bold',
        marginBottom: 20,
    },
    addMoneyButton: {
        backgroundColor: 'rgba(255,255,255,0.2)',
        alignSelf: 'flex-start',
        paddingHorizontal: 16,
        paddingVertical: 10,
        borderRadius: 10,
    },
    addMoneyText: {
        color: '#FFFFFF',
        fontWeight: 'bold',
        fontSize: 14,
    },
    historyItem: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 14,
        borderBottomWidth: 1,
        borderBottomColor: '#333333',
    },
    row: {
        flexDirection: 'row',
    },
    historyTitle: {
        color: '#FFFFFF',
        fontSize: 15,
        marginBottom: 4,
    },
    historyDate: {
        color: '#AAAAAA',
        fontSize: 12,
    },
    historyAmountNegative: {
        color: '#FFFFFF',
        fontWeight: 'bold',
        fontSize: 16,
    },
    historyAmountPositive: {
        color: '#4CAF50',
        fontWeight: 'bold',
        fontSize: 16,
    },
    bottomNav: {
        flexDirection: 'row',
        backgroundColor: '#1E1E1E',
        paddingVertical: 12,
        paddingBottom: 24,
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
    starsContainer: {
        flexDirection: 'row',
        gap: 12,
        marginBottom: 8
    },
    starIcon: {
        fontSize: 40,
    },
    ratingLabel: {
        color: '#FF9800',
        fontSize: 16,
        fontWeight: 'bold',
        marginBottom: 16
    },
    reviewInput: {
        backgroundColor: '#333333',
        color: '#FFF',
        width: '100%',
        borderRadius: 8,
        padding: 12,
        minHeight: 100,
        textAlignVertical: 'top',
        marginBottom: 20
    },
    modalButtons: {
        flexDirection: 'row',
        width: '100%'
    },
    rideStatusOverlay: {
        position: 'absolute',
        top: 20,
        left: 20,
        right: 20,
        backgroundColor: 'rgba(30,30,30,0.95)',
        padding: 20,
        borderRadius: 16,
        borderWidth: 1,
        borderColor: '#333',
        elevation: 5,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 4 },
        shadowOpacity: 0.3,
        shadowRadius: 5,
    },
    rideStatusTitle: {
        color: '#FF9800',
        fontSize: 16,
        fontWeight: 'bold',
        marginBottom: 8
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
    },
    inputContainer: {
        marginBottom: 16,
    },
    inputLabel: {
        color: '#AAAAAA',
        fontSize: 14,
        marginBottom: 8,
        fontWeight: '500',
    },
    smartMatchTopBar: {
        position: 'absolute',
        top: 14,
        left: 14,
        right: 14,
        zIndex: 10,
        flexDirection: 'row',
        gap: 8,
    },
    smartMatchBtn: {
        flex: 1,
        backgroundColor: '#FF9800',
        paddingVertical: 11,
        paddingHorizontal: 12,
        borderRadius: 12,
        alignItems: 'center',
        elevation: 6,
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 3 },
        shadowOpacity: 0.35,
        shadowRadius: 4,
    },
    smartMatchBtnText: {
        color: '#FFFFFF',
        fontWeight: 'bold',
        fontSize: 13,
    },
    demoFleetBtn: {
        backgroundColor: 'rgba(30, 30, 30, 0.94)',
        paddingVertical: 11,
        paddingHorizontal: 12,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: '#555555',
        alignItems: 'center',
        justifyContent: 'center',
        elevation: 6,
    },
    demoFleetBtnActive: {
        borderColor: '#4CAF50',
        backgroundColor: 'rgba(22, 38, 25, 0.95)',
    },
    demoFleetBtnText: {
        color: '#CCCCCC',
        fontSize: 12,
        fontWeight: 'bold',
    },
    driverMapPin: {
        backgroundColor: 'rgba(30, 30, 30, 0.85)',
        padding: 5,
        borderRadius: 18,
        borderWidth: 1.5,
        borderColor: '#FF9800',
    },
    driverMapPinSelected: {
        borderColor: '#00E676',
        borderWidth: 2.5,
        backgroundColor: 'rgba(0, 230, 118, 0.2)',
    },
    matchingBanner: {
        backgroundColor: 'rgba(0, 230, 118, 0.14)',
        borderWidth: 1,
        borderColor: 'rgba(0, 230, 118, 0.4)',
        borderRadius: 10,
        padding: 8,
        marginBottom: 10,
    },
    matchingBannerText: {
        color: '#00E676',
        fontSize: 11,
        fontWeight: 'bold',
    },
    quickDestChip: {
        backgroundColor: '#2A2A2A',
        borderRadius: 16,
        paddingHorizontal: 12,
        paddingVertical: 6,
        marginRight: 8,
        borderWidth: 1,
        borderColor: '#3D3D3D',
    },
    quickDestChipActive: {
        borderColor: '#FF9800',
        backgroundColor: 'rgba(255, 152, 0, 0.15)',
    },
    quickDestChipText: {
        color: '#CCCCCC',
        fontSize: 12,
        fontWeight: '600',
    },
});
