import React from 'react';
import { Animated, PanResponder, StyleSheet, Text, View } from 'react-native';

interface SwipeToggleProps {
    isOnline: boolean;
    onToggle: () => void;
    loading: boolean;
}

export default function SwipeToggle({ isOnline, onToggle, loading }: SwipeToggleProps) {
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
            tension: 40,
        }).start();
    }, [isOnline, maxSlide, pan]);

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
                const currentX = (online ? maxSlide : 0) + gestureState.dx;
                if (!online && currentX > maxSlide * 0.65) {
                    onToggleRef.current();
                } else if (online && currentX < maxSlide * 0.35) {
                    onToggleRef.current();
                } else {
                    Animated.spring(pan, {
                        toValue: online ? maxSlide : 0,
                        useNativeDriver: false,
                        friction: 8,
                        tension: 40,
                    }).start();
                }
            },
        })
    ).current;

    return (
        <View
            style={[
                styles.track,
                {
                    width: slideWidth,
                    backgroundColor: isOnline ? 'rgba(76, 175, 80, 0.2)' : '#333333',
                    borderColor: isOnline ? '#4CAF50' : '#555555',
                },
            ]}
        >
            <Text
                style={[
                    styles.label,
                    {
                        color: isOnline ? '#4CAF50' : '#AAAAAA',
                        paddingLeft: isOnline ? 0 : 25,
                        paddingRight: isOnline ? 25 : 0,
                    },
                ]}
            >
                {loading ? 'Bekleyin...' : isOnline ? 'Online' : 'Kaydır & Aç'}
            </Text>
            <Animated.View
                {...panResponder.panHandlers}
                style={[
                    styles.thumb,
                    {
                        width: thumbWidth,
                        backgroundColor: isOnline ? '#4CAF50' : '#FFFFFF',
                        transform: [{ translateX: pan }],
                    },
                ]}
            >
                <Text style={{ fontSize: 18 }}>{isOnline ? '🚙' : '⭕'}</Text>
            </Animated.View>
        </View>
    );
}

const styles = StyleSheet.create({
    track: {
        height: 44,
        borderRadius: 22,
        justifyContent: 'center',
        marginRight: 15,
        borderWidth: 1,
        overflow: 'hidden',
    },
    label: {
        position: 'absolute',
        width: '100%',
        textAlign: 'center',
        fontWeight: 'bold',
        fontSize: 13,
    },
    thumb: {
        height: 40,
        borderRadius: 20,
        position: 'absolute',
        left: 1,
        alignItems: 'center',
        justifyContent: 'center',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 2 },
        shadowOpacity: 0.3,
        shadowRadius: 3,
        elevation: 5,
    },
});
