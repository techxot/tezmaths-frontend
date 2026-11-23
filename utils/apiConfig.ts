/**
 * API configuration for backend service communication.
 * Uses EXPO_PUBLIC_API_URL environment variable, with fallback for development.
 */

const API_URL =
  process.env.EXPO_PUBLIC_API_URL || "http://localhost:5000";

export { API_URL };
