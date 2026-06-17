const admin = require('firebase-admin');
const serviceAccount = require('./service-key.json'); // Ensure this path is correct

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  databaseURL: 'https://tezmathsinnovations-default-rtdb.asia-southeast1.firebasedatabase.app'
});

async function createAdminAccount() {
  try {
    const adminEmail = 'tezmaths@admin.com';
    const adminPassword = 'admin@t32m392s';
    
    let userRecord;
    
    try {
      // First, try to get existing user
      userRecord = await admin.auth().getUserByEmail(adminEmail);
    
    } catch (error) {
      if (error.code === 'auth/user-not-found') {
        // User doesn't exist, create new one
        
        userRecord = await admin.auth().createUser({
          email: adminEmail,
          password: adminPassword,
          emailVerified: true,
          disabled: false,
        });
        
      } else {
        throw error;
      }
    }
    
    // Set custom claims for admin role
    try {
      await admin.auth().setCustomUserClaims(userRecord.uid, { 
        admin: true,
        role: 'admin'
      });
    
    } catch (claimsError) {
      console.error('Error setting custom claims:', claimsError.message);
    }
    
    // Try to store user data in Realtime Database
    try {
      const realtimeDb = admin.database();
      const userData = {
        fullName: 'Tez Maths Admin',
        username: 'admin',
        phoneNumber: '',
        email: adminEmail,
        avatar: 'default-admin-avatar.png',
        isnewuser: false,
        streak: 0,
        lastCompletionDate: null,
        highestCompletedLevelCompleted: 0,
        levelsScores: [],
        referrals: 0,
        totalPoints: 0,
        role: 'admin',
        createdAt: admin.database.ServerValue.TIMESTAMP,
      };
      
      await realtimeDb.ref('users').child(userRecord.uid).set(userData);
    
    } catch (realtimeError) {
      console.warn('Warning: Could not store data in Realtime Database:', realtimeError.message);
    }
    
    // Retrieve the user to verify everything worked
    const retrievedUser = await admin.auth().getUser(userRecord.uid);
    return retrievedUser;
    
  } catch (error) {
    console.error('Error in createAdminAccount:', error.message);
    throw error;
  }
}

// Run both functions
async function setupUsers() {
  try {
    
    const adminUser = await createAdminAccount();
    
  } catch (error) {
    console.error('❌ Failed to setup accounts:', error.message);
    process.exit(1);
  }
}

setupUsers();