import React from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';

interface DriverEarningsSectionProps {
    reservations: any[];
    activeInstantRides: any[];
}

export default function DriverEarningsSection({
    reservations,
    activeInstantRides,
}: DriverEarningsSectionProps) {
    const approvedReservations = reservations.filter((r) => r.status === 'Onaylandı');
    const completedInstantRides = activeInstantRides.filter((r) => r.status === 'completed');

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
                    <Text style={{ color: '#AAAAAA' }}>
                        Henüz onaylanmış bilet veya tamamlanmış anlık sürüşünüz yok.
                    </Text>
                ) : (
                    combinedLedger.map((item) => (
                        <View key={item.id} style={styles.historyItem}>
                            <View style={{ flex: 1, marginRight: 10 }}>
                                <Text style={styles.historyRoute}>{item.title}</Text>
                                <Text style={styles.historyMeta}>
                                    [{item.badge}]{' '}
                                    {item.createdAt
                                        ? new Date(item.createdAt).toLocaleDateString('tr-TR')
                                        : ''}
                                </Text>
                            </View>
                            <Text style={styles.historyAmount}>
                                + ₺{item.amount.toLocaleString('tr-TR')}
                            </Text>
                        </View>
                    ))
                )}
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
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
    subTitle: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '600',
        marginBottom: 12,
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
    historyMeta: {
        color: '#9E9E9E',
        fontSize: 11,
        marginTop: 2,
    },
    historyAmount: {
        color: '#4CAF50',
        fontWeight: 'bold',
    },
});
