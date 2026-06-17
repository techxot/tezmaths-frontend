module.exports = {
    dependencies: {
        'react-native-worklets': {
            platforms: {
                android: null,
            },
        },
    },
    assets: ['./assets/fonts/', './assets/images/'],
    permissions: ['android.permission.WRITE_EXTERNAL_STORAGE'],
};
