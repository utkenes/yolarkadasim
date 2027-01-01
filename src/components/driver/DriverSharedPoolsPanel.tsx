import React, { useState } from 'react';
import {
    ActivityIndicator,
    Pressable,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import {
    advanceSharedPoolStopByDriver,
    claimSharedPoolByDriver,
    SharedRidePoolRecord,
} from '../../services/sharedPoolService';

interface DriverSharedPoolsPanelProps {
    driverId: string;
    driverName: string;
    vehicleType: string;
    pools: SharedRidePoolRecord[];
    onOpenPoolChat: (pool: SharedRidePoolRecord) => void;
    onFocusPoolOnMap?: () => void;
}

export default function DriverSharedPoolsPanel({
    driverId,
    driverName,
    vehicleType,
    pools,
    onOpenPoolChat,
    onFocusPoolOnMap,
}: DriverSharedPoolsPanelProps) {
    const [busyPoolId, setBusyPoolId] = useState<string | null>(null);
    const [statusNotice, setStatusNotice] = useState<{
        tone: 'info' | 'error';
        text: string;
    } | null>(null);

    const visiblePools = pools.filter(
        (p) => !p.driverId || p.driverId === driverId
    );

    const handleClaim = async (pool: SharedRidePoolRecord) => {
        if (!driverId) return;
        setStatusNotice(null);
        setBusyPoolId(pool.id);
        try {
            await claimSharedPoolByDriver(pool.id, driverId, driverName, vehicleType);
            setStatusNotice({
                tone: 'info',
                text: 'Havuz görevi üstlenildi; çok duraklı rota haritaya yüklendi.',
            });
            if (onFocusPoolOnMap) {
                onFocusPoolOnMap();
            }
        } catch (err: any) {
            setStatusNotice({
                tone: 'error',
                text: err?.message || 'Havuz görevi üstlenilemedi.',
            });
        } finally {
            setBusyPoolId(null);
        }
    };

    const handleAdvanceStop = async (pool: SharedRidePoolRecord) => {
        setStatusNotice(null);
        setBusyPoolId(pool.id);
        try {
            const res = await advanceSharedPoolStopByDriver(pool);
            if (res.isCompleted) {
                setStatusNotice({
                    tone: 'info',
                    text: `Tüm duraklar tamamlandı ve ₺${pool.totalPoolPayoutTL} cüzdanınıza işlendi.`,
                });
            }
        } catch (err: any) {
            setStatusNotice({
                tone: 'error',
                text: err?.message || 'Durak ilerletilemedi.',
            });
        } finally {
            setBusyPoolId(null);
        }
    };

    if (visiblePools.length === 0) {
        return (
            <View style={styles.emptyFrame}>
                <Text style={styles.emptyTitle}>Planlı Paylaşımlı Havuzlar (0 aktif)</Text>
                <Text style={styles.emptyDesc}>
                    Yolcular haritadan Base Pool planı açtığında optimize edilmiş çok duraklı görevler burada listelenir.
                </Text>
            </View>
        );
    }

    return (
        <View style={styles.sectionWrapper}>
            <Text style={styles.sectionHeading}>
                Planlı Paylaşımlı Havuzlar ({visiblePools.length} aktif)
            </Text>
            {statusNotice && (
                <Pressable
                    style={[
                        styles.noticeBanner,
                        statusNotice.tone === 'error'
                            ? styles.noticeBannerError
                            : styles.noticeBannerInfo,
                    ]}
                    onPress={() => setStatusNotice(null)}
                >
                    <Text style={styles.noticeBannerText}>{statusNotice.text}</Text>
                </Pressable>
            )}

            {visiblePools.map((pool) => {
                const isMine = pool.driverId === driverId;
                const cursor = pool.currentStopCursor || 0;
                const nextStep = pool.orderedSteps[cursor];
                const isBusy = busyPoolId === pool.id;

                return (
                    <View
                        key={pool.id}
                        style={[styles.poolFrame, isMine && styles.poolFrameAssigned]}
                    >
                        <View style={styles.poolTopRow}>
                            <View style={styles.flex1}>
                                <Text style={styles.poolTitle}>
                                    {pool.requests.length} Yolculu Havuz · {pool.totalVehicleDistanceKm} km
                                </Text>
                                <Text style={styles.poolMeta}>
                                    Kalite {pool.poolQualityScore.toFixed(0)}/100 · ~{Math.round(pool.totalRouteDurationMinutes)} dk · {pool.orderedSteps.length} durak
                                </Text>
                            </View>
                            <View style={styles.payoutBox}>
                                <Text style={styles.payoutLabel}>Toplam Hakediş</Text>
                                <Text style={styles.payoutAmount}>₺{pool.totalPoolPayoutTL}</Text>
                            </View>
                        </View>

                        <View style={styles.stopsList}>
                            {pool.orderedSteps.map((st, idx) => {
                                const done = idx < cursor;
                                const isCurrent = isMine && idx === cursor;
                                return (
                                    <View
                                        key={st.stopId}
                                        style={[
                                            styles.stopLine,
                                            idx === pool.orderedSteps.length - 1 &&
                                                styles.stopLineLast,
                                        ]}
                                    >
                                        <View
                                            style={[
                                                styles.stepNumBox,
                                                done
                                                    ? styles.stepDoneBox
                                                    : isCurrent
                                                      ? styles.stepCurrentBox
                                                      : styles.stepPendingBox,
                                            ]}
                                        >
                                            <Text style={styles.stepNumText}>
                                                {st.sequenceNumber}
                                            </Text>
                                        </View>
                                        <Text
                                            style={[
                                                styles.stopDescText,
                                                done && styles.stopDescDone,
                                            ]}
                                            numberOfLines={1}
                                        >
                                            {st.type === 'pickup' ? 'Alış' : 'İniş'} · {st.passengerName} ({st.label})
                                        </Text>
                                    </View>
                                );
                            })}
                        </View>

                        <View style={styles.actionsRow}>
                            <Pressable
                                style={({ pressed }) => [
                                    styles.secondaryBtn,
                                    pressed && styles.pressed,
                                ]}
                                onPress={() => onOpenPoolChat(pool)}
                            >
                                <Text style={styles.secondaryBtnText}>Grup Sohbeti</Text>
                            </Pressable>

                            {!isMine ? (
                                <Pressable
                                    style={({ pressed }) => [
                                        styles.primaryClaimBtn,
                                        pressed && styles.pressed,
                                    ]}
                                    onPress={() => handleClaim(pool)}
                                    disabled={isBusy}
                                >
                                    {isBusy ? (
                                        <ActivityIndicator size="small" color="#121417" />
                                    ) : (
                                        <Text style={styles.primaryClaimText}>
                                            Havuz Görevini Üstlen
                                        </Text>
                                    )}
                                </Pressable>
                            ) : (
                                <Pressable
                                    style={({ pressed }) => [
                                        styles.advanceStopBtn,
                                        pressed && styles.pressed,
                                    ]}
                                    onPress={() => handleAdvanceStop(pool)}
                                    disabled={isBusy}
                                >
                                    {isBusy ? (
                                        <ActivityIndicator size="small" color="#121417" />
                                    ) : (
                                        <Text style={styles.advanceStopText}>
                                            {nextStep
                                                ? `${nextStep.sequenceNumber}. Durağı Tamamla (${nextStep.type === 'pickup' ? 'Alış' : 'İniş'})`
                                                : 'Havuzu Tamamla'}
                                        </Text>
                                    )}
                                </Pressable>
                            )}
                        </View>
                    </View>
                );
            })}
        </View>
    );
}

const styles = StyleSheet.create({
    sectionWrapper: {
        marginBottom: 18,
    },
    sectionHeading: {
        color: '#ECEFF4',
        fontSize: 16,
        fontWeight: '700',
        marginBottom: 10,
        fontVariant: ['tabular-nums'],
    },
    noticeBanner: {
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 6,
        backgroundColor: '#14171D',
        borderLeftWidth: 3,
        marginBottom: 10,
    },
    noticeBannerInfo: {
        borderLeftColor: '#00E676',
    },
    noticeBannerError: {
        borderLeftColor: '#EF5350',
    },
    noticeBannerText: {
        color: '#ECEFF4',
        fontSize: 12,
    },
    emptyFrame: {
        backgroundColor: '#1A1D24',
        borderRadius: 10,
        padding: 14,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.08)',
        marginBottom: 18,
    },
    emptyTitle: {
        color: '#ECEFF4',
        fontSize: 14,
        fontWeight: '700',
        marginBottom: 4,
    },
    emptyDesc: {
        color: '#9AA3B2',
        fontSize: 12,
        lineHeight: 18,
    },
    poolFrame: {
        backgroundColor: '#1A1D24',
        borderRadius: 10,
        padding: 14,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.09)',
        marginBottom: 12,
    },
    poolFrameAssigned: {
        borderColor: '#00E676',
    },
    flex1: {
        flex: 1,
    },
    poolTopRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 10,
    },
    poolTitle: {
        color: '#ECEFF4',
        fontSize: 15,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    poolMeta: {
        color: '#9AA3B2',
        fontSize: 12,
        marginTop: 2,
        fontVariant: ['tabular-nums'],
    },
    payoutBox: {
        alignItems: 'flex-end',
    },
    payoutLabel: {
        color: '#9AA3B2',
        fontSize: 10,
    },
    payoutAmount: {
        color: '#00E676',
        fontSize: 19,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    stopsList: {
        backgroundColor: '#14171D',
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 4,
        borderWidth: 1,
        borderColor: 'rgba(255, 255, 255, 0.06)',
        marginBottom: 10,
    },
    stopLine: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 6,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255, 255, 255, 0.05)',
        gap: 8,
    },
    stopLineLast: {
        borderBottomWidth: 0,
    },
    stepNumBox: {
        width: 20,
        height: 20,
        borderRadius: 4,
        justifyContent: 'center',
        alignItems: 'center',
    },
    stepDoneBox: {
        backgroundColor: 'rgba(154, 163, 178, 0.25)',
    },
    stepCurrentBox: {
        backgroundColor: '#00E676',
    },
    stepPendingBox: {
        backgroundColor: 'rgba(255, 152, 0, 0.25)',
    },
    stepNumText: {
        color: '#ECEFF4',
        fontSize: 11,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    stopDescText: {
        flex: 1,
        color: '#ECEFF4',
        fontSize: 12,
    },
    stopDescDone: {
        color: '#7A828E',
        textDecorationLine: 'line-through',
    },
    actionsRow: {
        flexDirection: 'row',
        gap: 8,
    },
    secondaryBtn: {
        minHeight: 40,
        paddingHorizontal: 12,
        borderRadius: 8,
        backgroundColor: '#14171D',
        borderWidth: 1,
        borderColor: 'rgba(100, 181, 246, 0.45)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    secondaryBtnText: {
        color: '#64B5F6',
        fontSize: 12,
        fontWeight: '700',
    },
    primaryClaimBtn: {
        flex: 1,
        minHeight: 40,
        borderRadius: 8,
        backgroundColor: '#FF9800',
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 10,
    },
    primaryClaimText: {
        color: '#121417',
        fontSize: 13,
        fontWeight: '700',
    },
    advanceStopBtn: {
        flex: 1,
        minHeight: 40,
        borderRadius: 8,
        backgroundColor: '#00E676',
        justifyContent: 'center',
        alignItems: 'center',
        paddingHorizontal: 10,
    },
    advanceStopText: {
        color: '#121417',
        fontSize: 12,
        fontWeight: '700',
        fontVariant: ['tabular-nums'],
    },
    pressed: {
        opacity: 0.82,
    },
});
