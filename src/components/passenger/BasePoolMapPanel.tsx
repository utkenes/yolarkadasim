import React, { useMemo, useState } from 'react';
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    View,
} from 'react-native';
import { GeoPoint } from '../../algorithms';
import {
    CandidateOpenPoolMatchPreview,
    CreateBasePoolInput,
    createOrJoinBasePool,
    estimateBasePoolUpfrontQuote,
    leaveOrCancelBasePool,
    rankCompatibleOpenPoolsForInput,
    SharedRidePoolRecord,
    simulateEnRouteCoRiderJoin,
} from '../../services/sharedPoolService';

interface BasePoolMapPanelProps {
    passengerId: string;
    passengerName: string;
    baseCoord: GeoPoint;
    destinationLabel: string;
    destinationCoord: GeoPoint | null;
    resolvedDestinationCoord: GeoPoint;
    onChangeDestination: (label: string, coord?: GeoPoint) => void;
    activePools: SharedRidePoolRecord[];
    myActivePool: SharedRidePoolRecord | null;
    poolSimRunning: boolean;
    poolSimProgress: number;
    poolRemainingKm: number;
    onTogglePoolSim: () => void;
    onOpenPoolChat: (pool: SharedRidePoolRecord) => void;
}

const DEPARTURE_OFFSETS = [
    { label: '+20 dk', minutes: 20 },
    { label: '+45 dk', minutes: 45 },
    { label: '+90 dk', minutes: 90 },
    { label: '+3 saat', minutes: 180 },
];

const FLEXIBILITY_OPTIONS = [
    { label: '±10 dk SLA', minutes: 10 },
    { label: '±15 dk SLA', minutes: 15 },
];

const QUICK_DESTINATIONS = [
    { label: 'Merkez Meydan', dLat: 0.016, dLng: 0.014 },
    { label: 'Üniversite Kampüsü', dLat: 0.031, dLng: -0.022 },
    { label: 'Teknokent', dLat: -0.024, dLng: 0.028 },
    { label: 'Otogar / Gar', dLat: 0.045, dLng: 0.035 },
];

const STATUS_LABELS: Record<SharedRidePoolRecord['status'], string> = {
    pooling_open: 'Yol Üstü Eşleşme Aranıyor',
    pool_matched: 'Yol Arkadaşı Eşleşti',
    driver_assigned: 'Sürücü Atandı',
    active_multistop: 'Çok Duraklı Sürüşte',
    completed: 'Tamamlandı',
    cancelled: 'İptal Edildi',
};

export default function BasePoolMapPanel({
    passengerId,
    passengerName,
    baseCoord,
    destinationLabel,
    destinationCoord,
    resolvedDestinationCoord,
    onChangeDestination,
    activePools,
    myActivePool,
    poolSimRunning,
    poolSimProgress,
    poolRemainingKm,
    onTogglePoolSim,
    onOpenPoolChat,
}: BasePoolMapPanelProps) {
    const [departureOffsetMin, setDepartureOffsetMin] = useState<number>(45);
    const [flexibilityMin, setFlexibilityMin] = useState<number>(10);
    const [seats, setSeats] = useState<number>(1);
    const [submitting, setSubmitting] = useState<boolean>(false);
    const [simulatingJoin, setSimulatingJoin] = useState<boolean>(false);
    const [showStopsExpanded, setShowStopsExpanded] = useState<boolean>(false);
    const [confirmingLeave, setConfirmingLeave] = useState<boolean>(false);
    const [feedbackBanner, setFeedbackBanner] = useState<{
        tone: 'info' | 'error';
        text: string;
    } | null>(null);

    const quote = useMemo(
        () => estimateBasePoolUpfrontQuote(baseCoord, resolvedDestinationCoord, seats),
        [baseCoord, resolvedDestinationCoord, seats]
    );

    const draftInput: CreateBasePoolInput = useMemo(
        () => ({
            passengerId,
            passengerName,
            pickup: baseCoord,
            pickupLabel: 'Mevcut Konum',
            dropoff: resolvedDestinationCoord,
            dropoffLabel: destinationLabel.trim() || 'Seçilen Hedef',
            departureOffsetMinutes: departureOffsetMin,
            flexibilityMinutes: flexibilityMin,
            seats,
        }),
        [
            passengerId,
            passengerName,
            baseCoord,
            resolvedDestinationCoord,
            destinationLabel,
            departureOffsetMin,
            flexibilityMin,
            seats,
        ]
    );

    const compatibleOpenPools: CandidateOpenPoolMatchPreview[] = useMemo(() => {
        if (myActivePool || !destinationLabel.trim()) return [];
        return rankCompatibleOpenPoolsForInput(draftInput, activePools).slice(0, 2);
    }, [myActivePool, destinationLabel, draftInput, activePools]);

    const handleCreateOrJoin = async (targetPoolId?: string) => {
        if (!destinationLabel.trim()) {
            setFeedbackBanner({
                tone: 'error',
                text: 'Haritaya dokunarak veya listeden varış noktasını belirleyin.',
            });
            return;
        }
        setFeedbackBanner(null);
        setSubmitting(true);
        try {
            if (!destinationCoord) {
                onChangeDestination(destinationLabel.trim(), resolvedDestinationCoord);
            }
            const res = await createOrJoinBasePool(draftInput, activePools, targetPoolId);
            setFeedbackBanner({
                tone: 'info',
                text: res.joinedExisting
                    ? 'Yol üstü aktif koridora katıldınız; Shapley v2 ücretiniz kilitlendi.'
                    : 'Planlı havuz açıldı; aynı yönde yolcu katıldıkça ücretiniz düşer.',
            });
        } catch (err: any) {
            setFeedbackBanner({
                tone: 'error',
                text: err?.message || 'Planlı havuz oluşturulamadı.',
            });
        } finally {
            setSubmitting(false);
        }
    };

    const handleSimulateCoRider = async () => {
        if (!myActivePool) return;
        setFeedbackBanner(null);
        setSimulatingJoin(true);
        try {
            const res = await simulateEnRouteCoRiderJoin(myActivePool);
            setFeedbackBanner({
                tone: res.accepted ? 'info' : 'error',
                text: res.message,
            });
        } catch (err: any) {
            setFeedbackBanner({
                tone: 'error',
                text: err?.message || 'Yol üstü yolcu eklenemedi.',
            });
        } finally {
            setSimulatingJoin(false);
        }
    };

    const handleExecuteLeave = async () => {
        if (!myActivePool) return;
        setConfirmingLeave(false);
        try {
            await leaveOrCancelBasePool(myActivePool, passengerId);
            setFeedbackBanner({
                tone: 'info',
                text: 'Havuzdan ayrıldınız; kalan rota yeniden optimize edildi.',
            });
        } catch (err: any) {
            setFeedbackBanner({
                tone: 'error',
                text: err?.message || 'Havuzdan ayrılma işlemi tamamlanamadı.',
            });
        }
    };

    if (myActivePool) {
        const myShare =
            myActivePool.shapleyShares.find((s) => s.requestId.includes(`_${passengerId}_`)) ??
            myActivePool.shapleyShares[0];
        const visibleSteps = showStopsExpanded
            ? myActivePool.orderedSteps
            : myActivePool.orderedSteps.slice(0, 4);

        return (
            <View style={styles.sheetContainer}>
                {feedbackBanner && (
                    <Pressable
                        style={[
                            styles.toastBanner,
                            feedbackBanner.tone === 'error'
                                ? styles.toastBannerError
                                : styles.toastBannerInfo,
                        ]}
                        onPress={() => setFeedbackBanner(null)}
                    >
                        <Text style={styles.toastBannerText}>{feedbackBanner.text}</Text>
                    </Pressable>
                )}
                <View style={styles.headerRow}>
                    <View style={styles.flex1}>
                        <Text style={styles.sheetTitle}>
                            {STATUS_LABELS[myActivePool.status]}
                        </Text>
                        <Text style={styles.metaLine}>
                            {myActivePool.requests.length} yolcu · {myActivePool.totalVehicleDistanceKm} km · Kalite {myActivePool.poolQualityScore.toFixed(0)}/100
                        </Text>
                    </View>
                    {myShare && (
                        <View style={styles.fareRightBox}>
                            {myShare.savingsTL > 0 && (
                                <Text style={styles.strikeFareText}>
                                    ₺{Math.round(myShare.soloFareTL)}
                                </Text>
                            )}
                            <Text style={styles.activeFareText}>
                                ₺{Math.round(myShare.shapleyFareTL)}
                            </Text>
                        </View>
                    )}
                </View>

                {myShare && (
                    <View style={styles.shapleyLedgerBox}>
                        <Text style={styles.shapleyHeaderText}>
                            Shapley v2 Payım (-%{myShare.savingsPercent} tasarruf)
                        </Text>
                        <Text style={styles.shapleyBreakdownText}>
                            Mesafe ₺{Math.round(myShare.marginalDistanceComponentTL)} · Süre ₺{Math.round(myShare.marginalDurationComponentTL)} · Durak ₺{Math.round(myShare.stopHandlingComponentTL)}
                        </Text>
                    </View>
                )}

                <View style={styles.stopsLedger}>
                    <View style={styles.stopsLedgerHeader}>
                        <Text style={styles.stopsLedgerTitle}>
                            Optimize Durak Sırası ({myActivePool.orderedSteps.length} durak)
                        </Text>
                        {poolSimProgress > 0 && (
                            <Text style={styles.liveEtaBadge}>
                                {poolSimProgress >= 1
                                    ? 'Varış Tamamlandı'
                                    : `Kalan ${poolRemainingKm} km`}
                            </Text>
                        )}
                    </View>

                    {visibleSteps.map((step, idx) => (
                        <View
                            key={step.stopId}
                            style={[
                                styles.stopRow,
                                idx === visibleSteps.length - 1 && styles.stopRowLast,
                            ]}
                        >
                            <View
                                style={[
                                    styles.stopIndexBadge,
                                    step.type === 'pickup'
                                        ? styles.pickupBadge
                                        : styles.dropoffBadge,
                                ]}
                            >
                                <Text style={styles.stopIndexText}>{step.sequenceNumber}</Text>
                            </View>
                            <View style={styles.flex1}>
                                <Text style={styles.stopLabelText} numberOfLines={1}>
                                    {step.type === 'pickup' ? 'Alış' : 'İniş'} · {step.passengerName} ({step.label})
                                </Text>
                            </View>
                            <Text style={styles.stopTimeText}>
                                +{Math.round(step.arrivalMinute)} dk
                            </Text>
                        </View>
                    ))}

                    {myActivePool.orderedSteps.length > 4 && (
                        <Pressable
                            style={styles.expandToggleBtn}
                            onPress={() => setShowStopsExpanded((prev) => !prev)}
                        >
                            <Text style={styles.expandToggleText}>
                                {showStopsExpanded
                                    ? 'Durak Listesini Daralt'
                                    : `Tüm Durakları Göster (${myActivePool.orderedSteps.length})`}
                            </Text>
                        </Pressable>
                    )}
                </View>

                <View style={styles.actionRow}>
                    {myActivePool.requests.length < 3 &&
                        (myActivePool.status === 'pooling_open' ||
                            myActivePool.status === 'pool_matched') && (
                            <Pressable
                                style={({ pressed }) => [
                                    styles.secondaryActionBtn,
                                    pressed && styles.btnPressed,
                                ]}
                                onPress={handleSimulateCoRider}
                                disabled={simulatingJoin}
                            >
                                {simulatingJoin ? (
                                    <ActivityIndicator size="small" color="#ECEFF4" />
                                ) : (
                                    <Text style={styles.secondaryActionText}>
                                        Yol Üstü Yolcu Ekle
                                    </Text>
                                )}
                            </Pressable>
                        )}

                    <Pressable
                        style={({ pressed }) => [
                            styles.secondaryActionBtn,
                            pressed && styles.btnPressed,
                        ]}
                        onPress={onTogglePoolSim}
                    >
                        <Text style={styles.simActionText}>
                            {poolSimRunning ? 'Simülasyonu Durdur' : 'Rotayı Canlandır'}
                        </Text>
                    </Pressable>

                    <Pressable
                        style={({ pressed }) => [
                            styles.secondaryActionBtn,
                            pressed && styles.btnPressed,
                        ]}
                        onPress={() => onOpenPoolChat(myActivePool)}
                    >
                        <Text style={styles.chatActionText}>Grup Sohbeti</Text>
                    </Pressable>
                </View>

                {myActivePool.status !== 'completed' &&
                    (!confirmingLeave ? (
                        <Pressable
                            style={({ pressed }) => [
                                styles.destructiveOutlineBtn,
                                pressed && styles.btnPressed,
                            ]}
                            onPress={() => setConfirmingLeave(true)}
                        >
                            <Text style={styles.destructiveText}>Havuzdan Ayrıl</Text>
                        </Pressable>
                    ) : (
                        <View style={styles.actionRow}>
                            <Pressable
                                style={({ pressed }) => [
                                    styles.secondaryActionBtn,
                                    pressed && styles.btnPressed,
                                ]}
                                onPress={() => setConfirmingLeave(false)}
                            >
                                <Text style={styles.secondaryActionText}>Vazgeç</Text>
                            </Pressable>
                            <Pressable
                                style={({ pressed }) => [
                                    styles.destructiveConfirmBtn,
                                    pressed && styles.btnPressed,
                                ]}
                                onPress={handleExecuteLeave}
                            >
                                <Text style={styles.destructiveText}>Ayrılmayı Onayla</Text>
                            </Pressable>
                        </View>
                    ))}
            </View>
        );
    }

    return (
        <KeyboardAvoidingView
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            style={styles.sheetContainer}
        >
            {feedbackBanner && (
                <Pressable
                    style={[
                        styles.toastBanner,
                        feedbackBanner.tone === 'error'
                            ? styles.toastBannerError
                            : styles.toastBannerInfo,
                    ]}
                    onPress={() => setFeedbackBanner(null)}
                >
                    <Text style={styles.toastBannerText}>{feedbackBanner.text}</Text>
                </Pressable>
            )}
            <View style={styles.headerRow}>
                <View style={styles.flex1}>
                    <Text style={styles.sheetTitle}>Base Pool Planla</Text>
                    <Text style={styles.metaLine}>
                        ~{quote.soloDistanceKm} km · Maks. +12 dk bireysel sapma garantisi
                    </Text>
                </View>
            </View>

            {/* 3 Kademeli Fiyat Karşılaştırma Şeridi (tabular-nums) */}
            <View style={styles.tierComparisonFrame}>
                <View style={styles.tierCol}>
                    <Text style={styles.tierLabel}>Tekil Çağrı</Text>
                    <Text style={styles.tierSoloPrice}>₺{quote.soloFareTL}</Text>
                </View>
                <View style={[styles.tierCol, styles.tierColDivider]}>
                    <Text style={styles.tierLabel}>Base Tavan (-%18)</Text>
                    <Text style={styles.tierCapPrice}>₺{quote.basePlanGuaranteedCapTL}</Text>
                </View>
                <View style={[styles.tierCol, styles.tierColDivider]}>
                    <Text style={styles.tierLabelHighlight}>Shapley Ortak</Text>
                    <Text style={styles.tierSharedPrice}>~₺{quote.projectedTwoRiderShapleyTL}</Text>
                </View>
            </View>

            {/* Kalkış Saati ve SLA Esneklik Seçicileri */}
            <Text style={styles.fieldLabel}>Kalkış Zamanı ve Esneklik</Text>
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.chipScroll}
            >
                {DEPARTURE_OFFSETS.map((opt) => {
                    const active = departureOffsetMin === opt.minutes;
                    return (
                        <Pressable
                            key={opt.minutes}
                            style={[styles.optionChip, active && styles.optionChipActive]}
                            onPress={() => setDepartureOffsetMin(opt.minutes)}
                        >
                            <Text
                                style={[
                                    styles.optionChipText,
                                    active && styles.optionChipTextActive,
                                ]}
                            >
                                {opt.label}
                            </Text>
                        </Pressable>
                    );
                })}
                {FLEXIBILITY_OPTIONS.map((flx) => {
                    const active = flexibilityMin === flx.minutes;
                    return (
                        <Pressable
                            key={flx.label}
                            style={[styles.optionChip, active && styles.optionChipSecondaryActive]}
                            onPress={() => setFlexibilityMin(flx.minutes)}
                        >
                            <Text
                                style={[
                                    styles.optionChipText,
                                    active && styles.optionChipSecondaryTextActive,
                                ]}
                            >
                                {flx.label}
                            </Text>
                        </Pressable>
                    );
                })}
                <Pressable
                    style={[styles.optionChip, seats === 2 && styles.optionChipSecondaryActive]}
                    onPress={() => setSeats((prev) => (prev === 1 ? 2 : 1))}
                >
                    <Text
                        style={[
                            styles.optionChipText,
                            seats === 2 && styles.optionChipSecondaryTextActive,
                        ]}
                    >
                        {seats} Koltuk
                    </Text>
                </Pressable>
            </ScrollView>

            {/* Hızlı Hedef Seçimi + Açık Etiketli Adres Girişi */}
            <Text style={styles.fieldLabel}>Varış Noktası (haritaya dokunun veya seçin)</Text>
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.chipScroll}
            >
                {QUICK_DESTINATIONS.map((preset) => {
                    const active = destinationLabel === preset.label;
                    return (
                        <Pressable
                            key={preset.label}
                            style={[styles.optionChip, active && styles.optionChipActive]}
                            onPress={() =>
                                onChangeDestination(preset.label, {
                                    latitude: baseCoord.latitude + preset.dLat,
                                    longitude: baseCoord.longitude + preset.dLng,
                                })
                            }
                        >
                            <Text
                                style={[
                                    styles.optionChipText,
                                    active && styles.optionChipTextActive,
                                ]}
                            >
                                {preset.label}
                            </Text>
                        </Pressable>
                    );
                })}
            </ScrollView>

            <TextInput
                style={styles.addressInput}
                value={destinationLabel}
                onChangeText={(txt) => onChangeDestination(txt)}
                placeholder="Örn: Kırıkkale Merkez veya Levent"
                placeholderTextColor="#7A828E"
            />

            {/* Uyumlu Açık Koridor Havuzları Varsa Doğrudan Katılım Listesi */}
            {compatibleOpenPools.length > 0 && (
                <View style={styles.openPoolsSection}>
                    <Text style={styles.fieldLabel}>
                        Yol Üstü Uyumlu Koridorlar ({compatibleOpenPools.length})
                    </Text>
                    {compatibleOpenPools.map((cand) => (
                        <View key={cand.pool.id} style={styles.openPoolRow}>
                            <View style={styles.flex1}>
                                <Text style={styles.openPoolTitle} numberOfLines={1}>
                                    %{cand.overlapPercent} ortak koridor · Kalite{' '}
                                    {cand.evaluatedCandidate.quality.totalScore.toFixed(0)}/100
                                </Text>
                                <Text style={styles.openPoolMeta}>
                                    Shapley ücretiniz ₺{cand.myEstimatedShapleyFareTL} (-%
                                    {cand.mySavingsPercent})
                                </Text>
                            </View>
                            <Pressable
                                style={({ pressed }) => [
                                    styles.joinCorridorBtn,
                                    pressed && styles.btnPressed,
                                ]}
                                onPress={() => handleCreateOrJoin(cand.pool.id)}
                                disabled={submitting}
                            >
                                <Text style={styles.joinCorridorBtnText}>Koridora Katıl</Text>
                            </Pressable>
                        </View>
                    ))}
                </View>
            )}

            <Pressable
                style={({ pressed }) => [
                    styles.primaryCreateBtn,
                    (!destinationLabel.trim() || submitting) && styles.btnDisabled,
                    pressed && styles.btnPressed,
                ]}
                onPress={() => handleCreateOrJoin()}
                disabled={!destinationLabel.trim() || submitting}
            >
                {submitting ? (
                    <ActivityIndicator size="small" color="#121417" />
                ) : (
                    <Text style={styles.primaryCreateBtnText}>
                        {compatibleOpenPools.length > 0
                            ? `En İyi Havuza Eşleştir (₺${compatibleOpenPools[0].myEstimatedShapleyFareTL})`
                            : `Planlı Havuz Aç (Tavan ₺${quote.basePlanGuaranteedCapTL})`}
                    </Text>
                )}
            </Pressable>
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    sheetContainer: {
        position: 'absolute',
        bottom: 12,
        left: 12,
        right: 12,
        backgroundColor: '#161920',
        borderRadius: 12,
        padding: 14,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.1)',
    },
    flex1: {
        flex: 1,
    },
    headerRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 10,
    },
    sheetTitle: {
        color: '#ECEFF4',
        fontSize: 16,
        fontWeight: '700',
        letterSpacing: -0.2,
    },
    metaLine: {
        color: '#9AA3B2',
        fontSize: 12,
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    fareRightBox: {
        alignItems: 'flex-end',
    },
    strikeFareText: {
        color: '#7A828E',
        fontSize: 12,
        textDecorationLine: 'line-through',
        fontVariant: ['tabular-nums'],
    },
    activeFareText: {
        color: '#00E676',
        fontSize: 20,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    tierComparisonFrame: {
        flexDirection: 'row',
        backgroundColor: '#1E222B',
        borderRadius: 8,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        marginBottom: 10,
        paddingVertical: 8,
    },
    tierCol: {
        flex: 1,
        alignItems: 'center',
        paddingHorizontal: 6,
    },
    tierColDivider: {
        borderLeftWidth: 1,
        borderLeftColor: 'rgba(255, 255, 255, 0.08)',
    },
    tierLabel: {
        color: '#9AA3B2',
        fontSize: 11,
    },
    tierLabelHighlight: {
        color: '#00E676',
        fontSize: 11,
        fontWeight: '600',
    },
    tierSoloPrice: {
        color: '#9AA3B2',
        fontSize: 14,
        fontWeight: '600',
        marginTop: 2,
        textDecorationLine: 'line-through',
        fontVariant: ['tabular-nums'],
    },
    tierCapPrice: {
        color: '#ECEFF4',
        fontSize: 15,
        fontWeight: '700',
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    tierSharedPrice: {
        color: '#00E676',
        fontSize: 15,
        fontWeight: '700',
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    fieldLabel: {
        color: '#B8C0CC',
        fontSize: 11,
        fontWeight: '600',
        marginBottom: 6,
    },
    chipScroll: {
        marginBottom: 8,
    },
    optionChip: {
        minHeight: 34,
        paddingHorizontal: 10,
        paddingVertical: 7,
        borderRadius: 6,
        backgroundColor: '#1E222B',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        marginRight: 6,
        justifyContent: 'center',
    },
    optionChipActive: {
        backgroundColor: 'rgba(255, 152, 0, 0.16)',
        borderColor: '#FF9800',
    },
    optionChipSecondaryActive: {
        backgroundColor: 'rgba(0, 230, 118, 0.14)',
        borderColor: '#00E676',
    },
    optionChipText: {
        color: '#C5CCD6',
        fontSize: 12,
        fontWeight: '500',
        fontVariant: ['tabular-nums'],
    },
    optionChipTextActive: {
        color: '#FF9800',
        fontWeight: '700',
    },
    optionChipSecondaryTextActive: {
        color: '#00E676',
        fontWeight: '700',
    },
    addressInput: {
        height: 40,
        backgroundColor: '#1E222B',
        borderRadius: 6,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.1)',
        paddingHorizontal: 12,
        color: '#ECEFF4',
        fontSize: 13,
        marginBottom: 10,
    },
    openPoolsSection: {
        marginBottom: 10,
    },
    openPoolRow: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: '#1E222B',
        borderRadius: 8,
        padding: 8,
        borderWidth: 1,
        borderColor: 'rgba(0, 230, 118, 0.28)',
        marginBottom: 6,
        gap: 8,
    },
    openPoolTitle: {
        color: '#ECEFF4',
        fontSize: 12,
        fontWeight: '600',
        fontVariant: ['tabular-nums'],
    },
    openPoolMeta: {
        color: '#00E676',
        fontSize: 11,
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    joinCorridorBtn: {
        minHeight: 36,
        paddingHorizontal: 12,
        borderRadius: 6,
        backgroundColor: 'rgba(0, 230, 118, 0.18)',
        borderWidth: 1,
        borderColor: '#00E676',
        justifyContent: 'center',
        alignItems: 'center',
    },
    joinCorridorBtnText: {
        color: '#00E676',
        fontSize: 12,
        fontWeight: '700',
    },
    primaryCreateBtn: {
        minHeight: 44,
        borderRadius: 8,
        backgroundColor: '#FF9800',
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 14,
    },
    primaryCreateBtnText: {
        color: '#121417',
        fontSize: 14,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    shapleyLedgerBox: {
        backgroundColor: '#1E222B',
        borderRadius: 8,
        padding: 8,
        borderWidth: 1,
        borderColor: 'rgba(0, 230, 118, 0.25)',
        marginBottom: 8,
    },
    shapleyHeaderText: {
        color: '#00E676',
        fontSize: 12,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    shapleyBreakdownText: {
        color: '#B8C0CC',
        fontSize: 11,
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    stopsLedger: {
        backgroundColor: '#1E222B',
        borderRadius: 8,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        paddingHorizontal: 10,
        paddingVertical: 6,
        marginBottom: 10,
    },
    stopsLedgerHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingBottom: 6,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255, 255, 255, 0.07)',
    },
    stopsLedgerTitle: {
        color: '#C5CCD6',
        fontSize: 11,
        fontWeight: '600',
        fontVariant: ['tabular-nums'],
    },
    liveEtaBadge: {
        color: '#00E676',
        fontSize: 11,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    stopRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 6,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255, 255, 255, 0.06)',
        gap: 8,
    },
    stopRowLast: {
        borderBottomWidth: 0,
    },
    stopIndexBadge: {
        width: 20,
        height: 20,
        borderRadius: 4,
        justifyContent: 'center',
        alignItems: 'center',
    },
    pickupBadge: {
        backgroundColor: 'rgba(0, 230, 118, 0.2)',
    },
    dropoffBadge: {
        backgroundColor: 'rgba(255, 152, 0, 0.22)',
    },
    stopIndexText: {
        color: '#ECEFF4',
        fontSize: 11,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    stopLabelText: {
        color: '#ECEFF4',
        fontSize: 12,
    },
    stopTimeText: {
        color: '#9AA3B2',
        fontSize: 11,
        fontVariant: ['tabular-nums'],
    },
    expandToggleBtn: {
        paddingVertical: 6,
        alignItems: 'center',
    },
    expandToggleText: {
        color: '#FF9800',
        fontSize: 11,
        fontWeight: '600',
    },
    actionRow: {
        flexDirection: 'row',
        gap: 6,
        marginBottom: 8,
    },
    secondaryActionBtn: {
        flex: 1,
        minHeight: 38,
        borderRadius: 6,
        backgroundColor: '#1E222B',
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.12)',
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 6,
    },
    secondaryActionText: {
        color: '#ECEFF4',
        fontSize: 11,
        fontWeight: '600',
        textAlign: 'center',
    },
    simActionText: {
        color: '#00E676',
        fontSize: 11,
        fontWeight: '700',
        textAlign: 'center',
    },
    chatActionText: {
        color: '#64B5F6',
        fontSize: 11,
        fontWeight: '700',
        textAlign: 'center',
    },
    destructiveOutlineBtn: {
        minHeight: 38,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: 'rgba(244, 67, 54, 0.5)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    destructiveConfirmBtn: {
        flex: 1,
        minHeight: 38,
        borderRadius: 6,
        backgroundColor: 'rgba(244, 67, 54, 0.16)',
        borderWidth: 1,
        borderColor: '#EF5350',
        justifyContent: 'center',
        alignItems: 'center',
    },
    toastBanner: {
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 6,
        backgroundColor: '#1E222B',
        borderLeftWidth: 3,
        marginBottom: 8,
    },
    toastBannerInfo: {
        borderLeftColor: '#00E676',
    },
    toastBannerError: {
        borderLeftColor: '#EF5350',
    },
    toastBannerText: {
        color: '#ECEFF4',
        fontSize: 12,
    },
    destructiveText: {
        color: '#EF5350',
        fontSize: 12,
        fontWeight: '600',
    },
    btnPressed: {
        opacity: 0.82,
    },
    btnDisabled: {
        opacity: 0.45,
    },
});
