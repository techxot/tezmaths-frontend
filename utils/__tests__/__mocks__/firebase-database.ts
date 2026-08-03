// Mock for firebase/database
export const get = jest.fn(async () => ({
  exists: () => false,
  val: () => null,
}));

export const ref = jest.fn(() => ({}));

export const update = jest.fn(async () => undefined);

export const set = jest.fn(async () => undefined);

export const onValue = jest.fn(() => jest.fn());

export const off = jest.fn();
