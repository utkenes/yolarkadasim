import { addDoc, collection, onSnapshot, query, where } from 'firebase/firestore';
import React, { useEffect, useRef, useState } from 'react';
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
import { auth, db } from '../../config/firebase';

export interface ChatContextTarget {
    channelId: string;
    title: string;
    peerName: string;
    currentUserRole: 'driver' | 'passenger';
    currentUserName: string;
}

interface RideChatModalProps {
    visible: boolean;
    target: ChatContextTarget | null;
    onClose: () => void;
}

interface ChatMessageItem {
    id: string;
    channelId: string;
    senderId: string;
    senderName: string;
    senderRole: 'driver' | 'passenger';
    text: string;
    createdAt: string;
}

const DRIVER_QUICK_REPLIES = [
    'Konumunuza yaklaştım 🚗',
    'Buluşma noktasındayım 📍',
    'Trafik var, 3 dk gecikeceğim 🚦',
    'Hazır olduğunuzda çıkabiliriz 👍',
];

const PASSENGER_QUICK_REPLIES = [
    'Konumda bekliyorum 📍',
    '2 dakikaya iniyorum 🏃',
    '1 adet valizim var 🧳',
    'Teşekkürler, görüşmek üzere 👍',
];

export default function RideChatModal({ visible, target, onClose }: RideChatModalProps) {
    const [messages, setMessages] = useState<ChatMessageItem[]>([]);
    const [inputText, setInputText] = useState('');
    const [loading, setLoading] = useState(false);
    const [sending, setSending] = useState(false);
    const scrollRef = useRef<ScrollView | null>(null);

    useEffect(() => {
        if (!visible || !target?.channelId) {
            setMessages([]);
            return;
        }

        setLoading(true);
        const qMsg = query(
            collection(db, 'Messages'),
            where('channelId', '==', target.channelId)
        );

        const unsubscribe = onSnapshot(
            qMsg,
            (snapshot) => {
                const list: ChatMessageItem[] = snapshot.docs.map((docSnap) => ({
                    id: docSnap.id,
                    ...(docSnap.data() as Omit<ChatMessageItem, 'id'>),
                }));
                list.sort(
                    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
                );
                setMessages(list);
                setLoading(false);
                setTimeout(() => {
                    scrollRef.current?.scrollToEnd({ animated: true });
                }, 80);
            },
            (err) => {
                console.error('Mesaj dinleme hatası:', err);
                setLoading(false);
            }
        );

        return () => unsubscribe();
    }, [visible, target?.channelId]);

    const sendMessageText = async (rawText: string) => {
        const trimmed = rawText.trim();
        const user = auth.currentUser;
        if (!trimmed || !target || !user || sending) return;

        setSending(true);
        try {
            await addDoc(collection(db, 'Messages'), {
                channelId: target.channelId,
                senderId: user.uid,
                senderName: target.currentUserName || (target.currentUserRole === 'driver' ? 'Sürücü' : 'Yolcu'),
                senderRole: target.currentUserRole,
                text: trimmed,
                createdAt: new Date().toISOString(),
            });
            setInputText('');
        } catch (err) {
            console.error('Mesaj gönderme hatası:', err);
        } finally {
            setSending(false);
        }
    };

    if (!target) return null;

    const currentUid = auth.currentUser?.uid;
    const quickReplies =
        target.currentUserRole === 'driver' ? DRIVER_QUICK_REPLIES : PASSENGER_QUICK_REPLIES;

    return (
        <Modal
            visible={visible}
            transparent={true}
            animationType="slide"
            onRequestClose={onClose}
        >
            <View style={styles.overlay}>
                <KeyboardAvoidingView
                    behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
                    style={styles.sheet}
                >
                    {/* Üst Başlık */}
                    <View style={styles.header}>
                        <View style={styles.peerAvatar}>
                            <Text style={styles.peerAvatarText}>
                                {target.peerName ? target.peerName.substring(0, 2).toUpperCase() : '💬'}
                            </Text>
                        </View>
                        <View style={{ flex: 1, marginHorizontal: 10 }}>
                            <Text style={styles.peerName} numberOfLines={1}>
                                {target.peerName}
                            </Text>
                            <Text style={styles.rideTitle} numberOfLines={1}>
                                {target.title}
                            </Text>
                        </View>
                        <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
                            <Text style={styles.closeBtnText}>✕</Text>
                        </TouchableOpacity>
                    </View>

                    {/* Mesaj Listesi */}
                    <ScrollView
                        ref={scrollRef}
                        style={styles.messageList}
                        contentContainerStyle={styles.messageListContent}
                        showsVerticalScrollIndicator={false}
                    >
                        {loading ? (
                            <View style={styles.emptyBox}>
                                <ActivityIndicator color="#FF9800" />
                                <Text style={styles.emptySubText}>Sohbet yükleniyor...</Text>
                            </View>
                        ) : messages.length === 0 ? (
                            <View style={styles.emptyBox}>
                                <Text style={styles.emptyIcon}>💬</Text>
                                <Text style={styles.emptyTitle}>Canlı Yolculuk Sohbeti</Text>
                                <Text style={styles.emptySubText}>
                                    Buluşma noktası, bagaj veya tahmini varış saati için alttaki hazır mesajları kullanabilir veya mesaj yazabilirsiniz.
                                </Text>
                            </View>
                        ) : (
                            messages.map((msg) => {
                                const isMine = msg.senderId === currentUid;
                                const timeStr = msg.createdAt
                                    ? new Date(msg.createdAt).toLocaleTimeString('tr-TR', {
                                          hour: '2-digit',
                                          minute: '2-digit',
                                      })
                                    : '';

                                return (
                                    <View
                                        key={msg.id}
                                        style={[
                                            styles.bubbleRow,
                                            isMine ? styles.bubbleRowMine : styles.bubbleRowPeer,
                                        ]}
                                    >
                                        <View
                                            style={[
                                                styles.bubble,
                                                isMine ? styles.bubbleMine : styles.bubblePeer,
                                            ]}
                                        >
                                            {!isMine && (
                                                <Text style={styles.senderLabel}>
                                                    {msg.senderName}
                                                </Text>
                                            )}
                                            <Text
                                                style={[
                                                    styles.messageText,
                                                    isMine && styles.messageTextMine,
                                                ]}
                                            >
                                                {msg.text}
                                            </Text>
                                            <Text
                                                style={[
                                                    styles.timeLabel,
                                                    isMine && styles.timeLabelMine,
                                                ]}
                                            >
                                                {timeStr}
                                            </Text>
                                        </View>
                                    </View>
                                );
                            })
                        )}
                    </ScrollView>

                    {/* Hızlı Yanıt Çipleri */}
                    <View style={styles.quickReplyBar}>
                        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                            {quickReplies.map((reply) => (
                                <TouchableOpacity
                                    key={reply}
                                    style={styles.quickChip}
                                    onPress={() => sendMessageText(reply)}
                                    activeOpacity={0.8}
                                >
                                    <Text style={styles.quickChipText}>{reply}</Text>
                                </TouchableOpacity>
                            ))}
                        </ScrollView>
                    </View>

                    {/* Mesaj Giriş Çubuğu */}
                    <View style={styles.inputRow}>
                        <TextInput
                            style={styles.textInput}
                            value={inputText}
                            onChangeText={setInputText}
                            placeholder="Mesajınızı yazın..."
                            placeholderTextColor="#888888"
                            returnKeyType="send"
                            onSubmitEditing={() => sendMessageText(inputText)}
                        />
                        <TouchableOpacity
                            style={[
                                styles.sendBtn,
                                (!inputText.trim() || sending) && styles.sendBtnDisabled,
                            ]}
                            onPress={() => sendMessageText(inputText)}
                            disabled={!inputText.trim() || sending}
                            activeOpacity={0.85}
                        >
                            {sending ? (
                                <ActivityIndicator size="small" color="#FFFFFF" />
                            ) : (
                                <Text style={styles.sendBtnText}>Gönder</Text>
                            )}
                        </TouchableOpacity>
                    </View>
                </KeyboardAvoidingView>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    overlay: {
        flex: 1,
        backgroundColor: 'rgba(0, 0, 0, 0.72)',
        justifyContent: 'flex-end',
    },
    sheet: {
        backgroundColor: '#161616',
        borderTopLeftRadius: 22,
        borderTopRightRadius: 22,
        height: '78%',
        borderTopWidth: 1,
        borderColor: '#2E2E2E',
        overflow: 'hidden',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 14,
        backgroundColor: '#1E1E1E',
        borderBottomWidth: 1,
        borderBottomColor: '#2C2C2C',
    },
    peerAvatar: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: 'rgba(255, 152, 0, 0.22)',
        borderWidth: 1,
        borderColor: '#FF9800',
        alignItems: 'center',
        justifyContent: 'center',
    },
    peerAvatarText: {
        color: '#FF9800',
        fontWeight: 'bold',
        fontSize: 15,
    },
    peerName: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: 'bold',
    },
    rideTitle: {
        color: '#9E9E9E',
        fontSize: 12,
        marginTop: 2,
    },
    closeBtn: {
        width: 34,
        height: 34,
        borderRadius: 17,
        backgroundColor: '#2A2A2A',
        alignItems: 'center',
        justifyContent: 'center',
    },
    closeBtnText: {
        color: '#CCCCCC',
        fontSize: 15,
        fontWeight: 'bold',
    },
    messageList: {
        flex: 1,
    },
    messageListContent: {
        padding: 14,
        paddingBottom: 20,
    },
    emptyBox: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 48,
        paddingHorizontal: 24,
    },
    emptyIcon: {
        fontSize: 36,
        marginBottom: 8,
    },
    emptyTitle: {
        color: '#FFFFFF',
        fontSize: 16,
        fontWeight: 'bold',
        marginBottom: 6,
    },
    emptySubText: {
        color: '#9E9E9E',
        fontSize: 12,
        textAlign: 'center',
        lineHeight: 18,
    },
    bubbleRow: {
        marginBottom: 10,
        flexDirection: 'row',
    },
    bubbleRowMine: {
        justifyContent: 'flex-end',
    },
    bubbleRowPeer: {
        justifyContent: 'flex-start',
    },
    bubble: {
        maxWidth: '80%',
        paddingHorizontal: 12,
        paddingVertical: 9,
        borderRadius: 14,
    },
    bubbleMine: {
        backgroundColor: '#FF9800',
        borderBottomRightRadius: 4,
    },
    bubblePeer: {
        backgroundColor: '#252525',
        borderBottomLeftRadius: 4,
        borderWidth: 1,
        borderColor: '#333333',
    },
    senderLabel: {
        color: '#FFB74D',
        fontSize: 11,
        fontWeight: 'bold',
        marginBottom: 2,
    },
    messageText: {
        color: '#EFEFEF',
        fontSize: 14,
        lineHeight: 19,
    },
    messageTextMine: {
        color: '#121212',
        fontWeight: '600',
    },
    timeLabel: {
        color: '#8E8E8E',
        fontSize: 10,
        alignSelf: 'flex-end',
        marginTop: 4,
    },
    timeLabelMine: {
        color: 'rgba(18, 18, 18, 0.72)',
    },
    quickReplyBar: {
        paddingVertical: 8,
        paddingHorizontal: 12,
        backgroundColor: '#1A1A1A',
        borderTopWidth: 1,
        borderTopColor: '#282828',
    },
    quickChip: {
        backgroundColor: '#262626',
        borderWidth: 1,
        borderColor: '#3A3A3A',
        borderRadius: 16,
        paddingHorizontal: 12,
        paddingVertical: 6,
        marginRight: 8,
    },
    quickChipText: {
        color: '#E0E0E0',
        fontSize: 12,
    },
    inputRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 12,
        paddingVertical: 10,
        backgroundColor: '#1E1E1E',
        borderTopWidth: 1,
        borderTopColor: '#2C2C2C',
        gap: 8,
    },
    textInput: {
        flex: 1,
        backgroundColor: '#2A2A2A',
        color: '#FFFFFF',
        borderRadius: 12,
        paddingHorizontal: 14,
        paddingVertical: 10,
        fontSize: 14,
        borderWidth: 1,
        borderColor: '#383838',
    },
    sendBtn: {
        backgroundColor: '#FF9800',
        paddingHorizontal: 16,
        paddingVertical: 11,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    sendBtnDisabled: {
        opacity: 0.45,
    },
    sendBtnText: {
        color: '#121212',
        fontWeight: 'bold',
        fontSize: 13,
    },
});
