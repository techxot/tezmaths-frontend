module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  roots: ['<rootDir>'],
  testMatch: ['**/__tests__/**/*.test.ts', '**/__tests__/**/*.test.js'],
  moduleFileExtensions: ['ts', 'tsx', 'js', 'jsx', 'json'],
  transform: {
    '^.+\\.tsx?$': 'ts-jest',
    '^.+\\.jsx?$': ['ts-jest', { useESM: false }],
  },
  transformIgnorePatterns: [
    'node_modules/(?!(@react-native|react-native|expo|@expo)/)',
  ],
  moduleNameMapper: {
    '^@react-native-async-storage/async-storage$':
      '<rootDir>/utils/__tests__/__mocks__/async-storage.ts',
    '^firebase/database$': '<rootDir>/utils/__tests__/__mocks__/firebase-database.ts',
    '^\\.\\./\\.\\./firebase/firebaseConfig$': '<rootDir>/utils/__tests__/__mocks__/firebaseConfig.ts',
    '^\\.\\./firebase/firebaseConfig$': '<rootDir>/utils/__tests__/__mocks__/firebaseConfig.ts',
  },
};
