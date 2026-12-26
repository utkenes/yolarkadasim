import React, { useState } from 'react';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';

interface PassengerWalletSectionProps {
    walletBalance: number;
    walletTransactions: any[];
    myReservations: any[];
    processingTopUp: boolean;
    onTopUpWallet: (amount: number) => Promise<void>;
}

export default function PassengerWalletSection({
    walletBalance,
    walletTransactions,
    myReservations,
    processingTopUp,
    onTopUpWallet,
}: PassengerWalletSectionProps) {
    const [showTopUpPanel, setShowTopUpPanel] = useState(false);
    const [customTopUpAmount, setCustomTopUpAmount] = useState('500');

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

    const handleConfirmTopUp = async () => {
        await onTopUpWallet(Number(customTopUpAmount));
        setShowTopUpPanel(false);
    };

    return (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionTitle}>💳 Cüzdanım</Text>

            <View style={styles.walletCard}>
                <Text style={styles.walletLabel}>Mevcut Firestore Bakiyesi</Text>
                <Text style={styles.walletBalance}>
                    ₺{' '}
                    {walletBalance.toLocaleString('tr-TR', {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                    })}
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
                        onPress={handleConfirmTopUp}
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
                        {'Henüz cüzdan hareketiniz bulunmuyor. Üstteki "+ Bakiye Yükle" butonuyla bakiye ekleyebilirsiniz.'}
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
                                    {isCredit ? '+' : '-'} ₺
                                    {Number(tx.amount || 0).toLocaleString('tr-TR')}
                                </Text>
                            </View>
                        );
                    })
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
    primaryButton: {
        backgroundColor: '#FF9800',
        paddingVertical: 16,
        borderRadius: 12,
        alignItems: 'center',
    },
    primaryButtonText: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: 'bold',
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
});
