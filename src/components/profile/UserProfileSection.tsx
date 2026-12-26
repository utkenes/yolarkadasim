import React from 'react';
import {
    ActivityIndicator,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';

interface UserProfileSectionProps {
    title: string;
    defaultRoleLabel: 'Sürücü' | 'Yolcu';
    userData: any;
    reviews?: any[];
    showReviewsSection?: boolean;
    isEditingProfile: boolean;
    editFullName: string;
    editUsername: string;
    editPhone: string;
    updatingProfile: boolean;
    onToggleEdit: () => void;
    onChangeFullName: (val: string) => void;
    onChangeUsername: (val: string) => void;
    onChangePhone: (val: string) => void;
    onSaveProfile: () => void;
    onConfirmLogout: () => void;
}

export default function UserProfileSection({
    title,
    defaultRoleLabel,
    userData,
    reviews = [],
    showReviewsSection = false,
    isEditingProfile,
    editFullName,
    editUsername,
    editPhone,
    updatingProfile,
    onToggleEdit,
    onChangeFullName,
    onChangeUsername,
    onChangePhone,
    onSaveProfile,
    onConfirmLogout,
}: UserProfileSectionProps) {
    const avgRating =
        reviews.length > 0
            ? (reviews.reduce((acc, curr) => acc + curr.rating, 0) / reviews.length).toFixed(1)
            : '5.0';

    return (
        <ScrollView contentContainerStyle={styles.scrollContent} showsVerticalScrollIndicator={false}>
            <Text style={styles.sectionTitle}>{title}</Text>

            <View style={[styles.card, { alignItems: 'center', paddingVertical: 30 }]}>
                <View style={styles.avatarLarge}>
                    <Text style={styles.avatarLargeText}>
                        {userData ? userData.fullName?.substring(0, 2).toUpperCase() : 'US'}
                    </Text>
                </View>
                <Text style={styles.fullNameText}>
                    {userData ? userData.fullName : 'Yükleniyor...'}
                </Text>
                <Text style={styles.usernameText}>
                    @{userData ? userData.username : 'kullanici_adi'}
                </Text>

                {showReviewsSection && (
                    <View style={styles.row}>
                        <View style={{ alignItems: 'center', marginHorizontal: 20 }}>
                            <Text style={styles.statValue}>⭐ {avgRating}</Text>
                            <Text style={styles.statLabel}>Ortalama Puan</Text>
                        </View>
                        <View style={{ alignItems: 'center', marginHorizontal: 20 }}>
                            <Text style={styles.statValue}>{reviews.length}</Text>
                            <Text style={styles.statLabel}>Değerlendirme</Text>
                        </View>
                    </View>
                )}
            </View>

            <View style={styles.card}>
                <View style={styles.cardTitleRow}>
                    <Text style={[styles.subTitle, { marginBottom: 0 }]}>Hesap Bilgileri</Text>
                    <TouchableOpacity onPress={onToggleEdit}>
                        <Text style={{ color: '#FF9800', fontWeight: 'bold' }}>
                            {isEditingProfile ? 'İptal Et' : 'Düzenle'}
                        </Text>
                    </TouchableOpacity>
                </View>

                <View style={[styles.historyItem, { borderBottomWidth: isEditingProfile ? 0 : 1 }]}>
                    <Text style={{ color: '#AAAAAA' }}>Ad Soyad</Text>
                    {isEditingProfile ? (
                        <TextInput
                            style={styles.inlineInput}
                            value={editFullName}
                            onChangeText={onChangeFullName}
                            placeholderTextColor="#AAAAAA"
                        />
                    ) : (
                        <Text style={{ color: '#FFFFFF' }}>
                            {userData ? userData.fullName : 'Yükleniyor...'}
                        </Text>
                    )}
                </View>

                <View style={[styles.historyItem, { borderBottomWidth: isEditingProfile ? 0 : 1 }]}>
                    <Text style={{ color: '#AAAAAA' }}>Kullanıcı Adı</Text>
                    {isEditingProfile ? (
                        <TextInput
                            style={styles.inlineInput}
                            value={editUsername}
                            onChangeText={onChangeUsername}
                            autoCapitalize="none"
                            placeholderTextColor="#AAAAAA"
                        />
                    ) : (
                        <Text style={{ color: '#FFFFFF' }}>
                            @{userData ? userData.username : 'kullanici_adi'}
                        </Text>
                    )}
                </View>

                <View style={[styles.historyItem, { borderBottomWidth: isEditingProfile ? 0 : 1 }]}>
                    <Text style={{ color: '#AAAAAA' }}>Telefon</Text>
                    {isEditingProfile ? (
                        <TextInput
                            style={styles.inlineInput}
                            value={editPhone}
                            onChangeText={onChangePhone}
                            keyboardType="phone-pad"
                            placeholderTextColor="#AAAAAA"
                        />
                    ) : (
                        <Text style={{ color: '#FFFFFF' }}>
                            {userData ? userData.phone : 'Yükleniyor...'}
                        </Text>
                    )}
                </View>

                <View style={styles.historyItem}>
                    <Text style={{ color: '#AAAAAA' }}>E-Posta</Text>
                    <Text style={{ color: '#FFFFFF' }}>
                        {userData ? userData.email : 'Yükleniyor...'}
                    </Text>
                </View>

                <View style={styles.historyItem}>
                    <Text style={{ color: '#AAAAAA' }}>Rol</Text>
                    <Text style={{ color: '#FF9800', fontWeight: 'bold' }}>
                        {userData ? userData.role : defaultRoleLabel}
                    </Text>
                </View>

                {isEditingProfile && (
                    <TouchableOpacity
                        style={[styles.primaryButton, { marginTop: 16 }]}
                        onPress={onSaveProfile}
                        disabled={updatingProfile}
                    >
                        {updatingProfile ? (
                            <ActivityIndicator color="#FFFFFF" />
                        ) : (
                            <Text style={styles.primaryButtonText}>Kaydet</Text>
                        )}
                    </TouchableOpacity>
                )}
            </View>

            {showReviewsSection && (
                <View style={styles.card}>
                    <Text style={styles.subTitle}>Son Değerlendirmeler</Text>
                    {reviews.length === 0 ? (
                        <Text style={{ color: '#AAAAAA' }}>Henüz bir değerlendirme almadınız.</Text>
                    ) : (
                        reviews.slice(0, 5).map((rev) => (
                            <View key={rev.id} style={styles.reviewRow}>
                                <View
                                    style={[
                                        styles.row,
                                        { justifyContent: 'space-between', marginBottom: 6 },
                                    ]}
                                >
                                    <Text style={{ color: '#FFF', fontWeight: 'bold' }}>
                                        {rev.passengerName}
                                    </Text>
                                    <Text style={{ color: '#FFC107' }}>
                                        {[...Array(5)]
                                            .map((_, i) => (i < rev.rating ? '★' : '☆'))
                                            .join('')}
                                    </Text>
                                </View>
                                {rev.comment ? (
                                    <Text style={styles.reviewComment}>{`"${rev.comment}"`}</Text>
                                ) : null}
                                <Text style={{ color: '#666', fontSize: 12 }}>
                                    {new Date(rev.createdAt).toLocaleDateString('tr-TR')}
                                </Text>
                            </View>
                        ))
                    )}
                </View>
            )}

            <TouchableOpacity
                style={[styles.dangerButtonOutline, { marginTop: 20, paddingVertical: 16 }]}
                activeOpacity={0.8}
                onPress={onConfirmLogout}
            >
                <Text style={[styles.dangerButtonText, { fontSize: 16 }]}>Çıkış Yap</Text>
            </TouchableOpacity>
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
    avatarLarge: {
        backgroundColor: '#FF9800',
        width: 80,
        height: 80,
        borderRadius: 40,
        marginBottom: 16,
        alignItems: 'center',
        justifyContent: 'center',
    },
    avatarLargeText: {
        color: '#FFFFFF',
        fontWeight: 'bold',
        fontSize: 32,
    },
    fullNameText: {
        color: '#FFFFFF',
        fontSize: 24,
        fontWeight: 'bold',
        marginBottom: 4,
    },
    usernameText: {
        color: '#AAAAAA',
        fontSize: 16,
        marginBottom: 16,
    },
    row: {
        flexDirection: 'row',
    },
    statValue: {
        color: '#FFFFFF',
        fontSize: 20,
        fontWeight: 'bold',
    },
    statLabel: {
        color: '#AAAAAA',
        fontSize: 14,
    },
    cardTitleRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginBottom: 12,
    },
    subTitle: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: '600',
        marginBottom: 12,
    },
    historyItem: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: '#333333',
    },
    inlineInput: {
        backgroundColor: '#333333',
        borderRadius: 10,
        color: '#FFFFFF',
        fontSize: 15,
        flex: 1,
        marginLeft: 16,
        padding: 8,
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
    reviewRow: {
        borderBottomWidth: 1,
        borderBottomColor: '#333',
        paddingVertical: 12,
    },
    reviewComment: {
        color: '#AAAAAA',
        fontStyle: 'italic',
        marginBottom: 6,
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
});
