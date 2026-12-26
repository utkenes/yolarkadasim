import React from 'react';
import {
    ActivityIndicator,
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';

interface RatingReviewModalProps {
    visible: boolean;
    ratingValue: number;
    reviewText: string;
    submitting: boolean;
    onChangeRating: (val: number) => void;
    onChangeText: (text: string) => void;
    onClose: () => void;
    onSubmit: () => void;
}

export function RatingReviewModal({
    visible,
    ratingValue,
    reviewText,
    submitting,
    onChangeRating,
    onChangeText,
    onClose,
    onSubmit,
}: RatingReviewModalProps) {
    return (
        <Modal
            transparent={true}
            visible={visible}
            animationType="fade"
            onRequestClose={onClose}
        >
            <View style={styles.modalOverlay}>
                <KeyboardAvoidingView
                    behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                    style={styles.modalContent}
                >
                    <Text style={styles.modalTitle}>Sürücüyü Değerlendir</Text>

                    <View style={styles.starsContainer}>
                        {[1, 2, 3, 4, 5].map((star) => (
                            <TouchableOpacity key={star} onPress={() => onChangeRating(star)}>
                                <Text
                                    style={[
                                        styles.starIcon,
                                        { color: star <= ratingValue ? '#FFC107' : '#555555' },
                                    ]}
                                >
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
                        onChangeText={onChangeText}
                    />

                    <View style={styles.modalButtons}>
                        <TouchableOpacity
                            style={[styles.secondaryButton, { flex: 1, marginRight: 8 }]}
                            onPress={onClose}
                        >
                            <Text style={styles.secondaryButtonText}>İptal</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[styles.primaryButton, { flex: 1, marginLeft: 8 }]}
                            onPress={onSubmit}
                            disabled={submitting}
                        >
                            {submitting ? (
                                <ActivityIndicator color="#FFF" />
                            ) : (
                                <Text style={styles.primaryButtonText}>Gönder</Text>
                            )}
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </View>
        </Modal>
    );
}

interface DriverProfileModalProps {
    visible: boolean;
    loading: boolean;
    driverProfile: any;
    driverReviews: any[];
    onClose: () => void;
}

export function DriverProfileModal({
    visible,
    loading,
    driverProfile,
    driverReviews,
    onClose,
}: DriverProfileModalProps) {
    return (
        <Modal
            transparent={true}
            visible={visible}
            animationType="slide"
            onRequestClose={onClose}
        >
            <View style={styles.modalOverlay}>
                <View
                    style={[
                        styles.modalContent,
                        { maxHeight: '80%', padding: 0, overflow: 'hidden' },
                    ]}
                >
                    {loading ? (
                        <View style={{ padding: 40, alignItems: 'center' }}>
                            <ActivityIndicator size="large" color="#FF9800" />
                            <Text style={{ color: '#FFF', marginTop: 10 }}>
                                Sürücü bilgileri yükleniyor...
                            </Text>
                        </View>
                    ) : (
                        driverProfile && (
                            <ScrollView
                                style={{ width: '100%' }}
                                contentContainerStyle={{ padding: 20 }}
                            >
                                <View style={{ alignItems: 'center', marginBottom: 20 }}>
                                    <View style={styles.driverProfileBadge}>
                                        <Text style={styles.driverInitials}>
                                            {driverProfile.fullName
                                                ?.substring(0, 2)
                                                .toUpperCase() || 'SÜ'}
                                        </Text>
                                    </View>
                                    <Text
                                        style={{
                                            color: '#FFF',
                                            fontSize: 22,
                                            fontWeight: 'bold',
                                            marginTop: 12,
                                        }}
                                    >
                                        {driverProfile.fullName}
                                    </Text>
                                    <View
                                        style={{
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            marginTop: 8,
                                        }}
                                    >
                                        <Text
                                            style={{
                                                color: '#FFC107',
                                                fontSize: 18,
                                                marginRight: 4,
                                            }}
                                        >
                                            ⭐
                                        </Text>
                                        <Text
                                            style={{
                                                color: '#FFF',
                                                fontSize: 16,
                                                fontWeight: 'bold',
                                            }}
                                        >
                                            {driverReviews.length > 0
                                                ? (
                                                      driverReviews.reduce(
                                                          (acc, curr) => acc + curr.rating,
                                                          0
                                                      ) / driverReviews.length
                                                  ).toFixed(1)
                                                : '5.0'}
                                        </Text>
                                        <Text
                                            style={{
                                                color: '#AAAAAA',
                                                fontSize: 14,
                                                marginLeft: 8,
                                            }}
                                        >
                                            ({driverReviews.length} Değerlendirme)
                                        </Text>
                                    </View>
                                </View>

                                <View style={styles.reviewsBox}>
                                    <Text
                                        style={{
                                            color: '#FFF',
                                            fontSize: 16,
                                            fontWeight: 'bold',
                                            marginBottom: 10,
                                        }}
                                    >
                                        Son Yorumlar
                                    </Text>
                                    {driverReviews.length === 0 ? (
                                        <Text style={{ color: '#AAAAAA' }}>
                                            Henüz değerlendirme yok.
                                        </Text>
                                    ) : (
                                        driverReviews.slice(0, 5).map((rev) => (
                                            <View key={rev.id} style={styles.reviewItem}>
                                                <View style={styles.reviewHeader}>
                                                    <Text
                                                        style={{
                                                            color: '#FFF',
                                                            fontWeight: 'bold',
                                                            fontSize: 14,
                                                        }}
                                                    >
                                                        {rev.passengerName}
                                                    </Text>
                                                    <Text
                                                        style={{
                                                            color: '#FFC107',
                                                            fontSize: 12,
                                                        }}
                                                    >
                                                        {[...Array(5)]
                                                            .map((_, i) =>
                                                                i < rev.rating ? '★' : '☆'
                                                            )
                                                            .join('')}
                                                    </Text>
                                                </View>
                                                {rev.comment ? (
                                                    <Text style={styles.reviewComment}>
                                                        {`"${rev.comment}"`}
                                                    </Text>
                                                ) : null}
                                                <Text style={{ color: '#666', fontSize: 11 }}>
                                                    {new Date(rev.createdAt).toLocaleDateString(
                                                        'tr-TR'
                                                    )}
                                                </Text>
                                            </View>
                                        ))
                                    )}
                                </View>

                                <TouchableOpacity
                                    style={styles.primaryButton}
                                    activeOpacity={0.8}
                                    onPress={onClose}
                                >
                                    <Text style={styles.primaryButtonText}>Kapat</Text>
                                </TouchableOpacity>
                            </ScrollView>
                        )
                    )}
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    modalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.6)',
        justifyContent: 'center',
        alignItems: 'center',
        padding: 20,
    },
    modalContent: {
        backgroundColor: '#1E1E1E',
        borderRadius: 16,
        padding: 24,
        width: '100%',
        alignItems: 'center',
    },
    modalTitle: {
        color: '#FFF',
        fontSize: 20,
        fontWeight: 'bold',
        marginBottom: 16,
    },
    starsContainer: {
        flexDirection: 'row',
        gap: 12,
        marginBottom: 8,
    },
    starIcon: {
        fontSize: 40,
    },
    ratingLabel: {
        color: '#FF9800',
        fontSize: 16,
        fontWeight: 'bold',
        marginBottom: 16,
    },
    reviewInput: {
        backgroundColor: '#333333',
        color: '#FFF',
        width: '100%',
        borderRadius: 8,
        padding: 12,
        minHeight: 100,
        textAlignVertical: 'top',
        marginBottom: 20,
    },
    modalButtons: {
        flexDirection: 'row',
        width: '100%',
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
    driverProfileBadge: {
        backgroundColor: '#333333',
        width: 64,
        height: 64,
        borderRadius: 32,
        alignItems: 'center',
        justifyContent: 'center',
    },
    driverInitials: {
        color: '#AAAAAA',
        fontWeight: 'bold',
        fontSize: 28,
    },
    reviewsBox: {
        backgroundColor: '#2A2A2A',
        borderRadius: 8,
        padding: 16,
        marginBottom: 20,
    },
    reviewItem: {
        borderBottomWidth: 1,
        borderBottomColor: '#333',
        paddingVertical: 10,
    },
    reviewHeader: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        marginBottom: 4,
    },
    reviewComment: {
        color: '#AAAAAA',
        fontStyle: 'italic',
        fontSize: 13,
        marginBottom: 4,
    },
});
