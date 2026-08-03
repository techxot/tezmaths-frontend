// Mock for firebase/firebaseConfig
export const auth = {
  currentUser: null as {
    uid: string;
    isAnonymous: boolean;
    providerData: unknown[];
  } | null,
  onAuthStateChanged: jest.fn(),
  signOut: jest.fn(),
};

export const database = {
  ref: jest.fn(),
  get: jest.fn(),
  update: jest.fn(),
  set: jest.fn(),
};
