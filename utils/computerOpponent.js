// utils/computerOpponent.js
import * as FB from './firebaseService';

const OPPONENT_NAMES = [
    "Arjun", "Priya", "Rohan", "Ananya", "Vikram",
    "Sneha", "Aditya", "Kavya", "Rahul", "Ishaan",
    'Aarav', 'Simran', 'Rudra', 'Neel', 'Aadhya',
    'Karan', 'Meera', 'Shaurya', 'Naina', 'Varun',
    'Myra', 'Tushar', 'Veer', 'Riya', 'Sahil',
    'Kriti', 'Dev', 'Pooja', 'Aryan', 'Saanvi',
    'Ishita', 'Parth', 'Komal', 'Ayush', 'Shreya',
    'Chirag', 'Diya', 'Kabir', 'Payal', 'Manav',
    'Daksh', 'Aarti', 'Mohit', 'Navya', 'Om',
    'Radhika', 'Kunal', 'Muskaan', 'Harsh',
    'Isha', 'Gaurav', 'Pari', 'Abhishek', 'Nikhil',
    'Preeti', 'Tanay', 'Sonal', 'Saurabh', 'Aarohi',
    'Deepak', 'Sakshi', 'Reyansh', 'Heena', 'Raj',
    'Jyoti', 'Pranav', 'Neha', 'Ashish', 'Bhavna',
    'Yuvraj', 'Rekha', 'Shrey', 'Alka', 'Samar',
    'Sunita', 'Uday', 'Divya', 'Amit', 'Seema',
    'Laksh', 'Ritik', 'Vivek', 'Hemant', 'Anurag',
    'Pankaj', 'Ritesh', 'Lokesh', 'Naveen', 'Tarun',
    'Vinay', 'Rakesh', 'Ajay', 'Dinesh', 'Naresh',
    'Sanjay', 'Monika', 'Anjali', 'Pallavi', 'Rashmi',
    'Nidhi', 'Garima', 'Shruti', 'Tanvi', 'Pihu', 'Khushi',
];

const FIXED_POINT_PER_QUESTION = 4;
const OPPONENT_AVATARS = [0, 1, 2, 3, 4, 5];
const COMPUTER_MIN_ANSWER_TIME = 1000; // 1 second
const COMPUTER_MAX_ANSWER_TIME = 3000; // 3 seconds

class ComputerOpponent {
    constructor() {
        this.name = this.selectRandomName();
        this.avatar = this.selectRandomAvatar();
        this.userId = this.generateUserId();
        this.answerTimeouts = new Map();
        this.answeredQuestions = new Set();
    }

    generateUserId() {
        const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
        let id = 'cpu_';
        for (let i = 0; i < 20; i++) {
            id += chars.charAt(Math.floor(Math.random() * chars.length));
        }
        return id;
    }

    selectRandomName() {
        return OPPONENT_NAMES[Math.floor(Math.random() * OPPONENT_NAMES.length)];
    }

    selectRandomAvatar() {
        return OPPONENT_AVATARS[Math.floor(Math.random() * OPPONENT_AVATARS.length)];
    }

    generateAnswer(correctAnswer) {
        const shouldBeCorrect = Math.random() < 0.80;

        if (shouldBeCorrect) {
            return correctAnswer.toString();
        } else {
            const correct = parseFloat(correctAnswer);
            if (isNaN(correct)) return correctAnswer.toString();

            const wrongOptions = [
                correct + Math.floor(Math.random() * 5) + 1,
                correct - Math.floor(Math.random() * 5) - 1,
                correct + 10,
                correct - 10,
            ];
            return wrongOptions[Math.floor(Math.random() * wrongOptions.length)].toString();
        }
    }

    scheduleAnswer(roomId, questionData, questionIndex, questionStartTime) {
        if (!roomId || !questionData || typeof questionIndex !== 'number' || !questionStartTime) {
            console.error('[ComputerOpponent] Invalid parameters:', {
                roomId: !!roomId,
                hasQuestionData: !!questionData,
                hasCorrectAnswer: !!questionData?.correctAnswer,
                questionIndex: questionIndex,
                questionStartTime: questionStartTime
            });
            return;
        }

        if (!questionData.correctAnswer) {
            console.error('[ComputerOpponent] No correctAnswer in questionData');
            return;
        }

        const questionKey = `${roomId}_${questionIndex}`;
        if (this.answeredQuestions.has(questionKey)) {
            return;
        }

        this.clearAnswer(roomId);

        const now = Date.now();
        const elapsed = now - questionStartTime;
        const targetTime = Math.floor(Math.random() * (COMPUTER_MAX_ANSWER_TIME - COMPUTER_MIN_ANSWER_TIME + 1)) + COMPUTER_MIN_ANSWER_TIME;
        const delay = Math.max(100, targetTime - elapsed);

        this.answeredQuestions.add(questionKey);

        const timeoutId = setTimeout(async () => {
            try {
                await this.submitAnswer(roomId, questionData, questionIndex, questionKey);
            } catch (error) {
                console.error('[ComputerOpponent] Error in answer timeout:', error);
                this.answeredQuestions.delete(questionKey);
            }
        }, delay);

        this.answerTimeouts.set(roomId, {
            timeoutId,
            questionIndex,
            questionKey
        });
    }

    async submitAnswer(roomId, questionData, questionIndex, questionKey) {
        const answer = this.generateAnswer(questionData.correctAnswer);

        try {
            const { data: room, exists } = await FB.getRoomData(roomId);

            if (!exists || !room) {
                this.answeredQuestions.delete(questionKey);
                return;
            }

            if (room.status !== "playing") {
                return;
            }

            if (room.currentQuestion !== questionIndex) {
                return;
            }

            if (room.currentWinner) {
                return;
            }

            const computerPlayer = room.players?.[this.userId];
            if (!computerPlayer) {
                console.error(`[ComputerOpponent] Computer player not found in room`);
                return;
            }

            // Use the questionData passed from scheduleAnswer (already has correctAnswer)
            // This avoids fetching from roomQuestions node — zero extra bandwidth
            const isCorrect = questionData.correctAnswer.toString().toLowerCase() === answer.toLowerCase();

            if (!isCorrect) {
                await FB.updatePlayer(roomId, this.userId, {
                    answer: answer,
                    consecutiveCorrect: 0,
                    answeredAt: Date.now()
                });
                return;
            }

            const pointsToAdd = FIXED_POINT_PER_QUESTION;
            const newScore = (computerPlayer.score || 0) + pointsToAdd;

            const updates = {
                [`players/${this.userId}/score`]: newScore,
                [`players/${this.userId}/winner`]: true,
                [`players/${this.userId}/answer`]: answer,
                [`players/${this.userId}/answeredAt`]: Date.now(),
                [`players/${this.userId}/consecutiveCorrect`]: (computerPlayer.consecutiveCorrect || 0) + 1,
                currentWinner: this.userId,
            };

            Object.keys(room.players).forEach((playerId) => {
                if (playerId !== this.userId) {
                    updates[`players/${playerId}/consecutiveCorrect`] = 0;
                }
            });

            await FB.updateRoom(roomId, updates);

            setTimeout(async () => {
                try {
                    const { battleManager } = await import('./battleManager');
                    await battleManager.startQuestionTransition(roomId, 2000);
                } catch (error) {
                    console.error('[ComputerOpponent] Error starting transition:', error);
                }
            }, 1000);

        } catch (error) {
            console.error('[ComputerOpponent] Error submitting answer:', error);
            this.answeredQuestions.delete(questionKey);
        }
    }

    clearAnswer(roomId) {
        const timeoutData = this.answerTimeouts.get(roomId);
        if (timeoutData) {
            clearTimeout(timeoutData.timeoutId);
            this.answerTimeouts.delete(roomId);
        }
    }

    clearAnsweredQuestions(roomId) {
        for (const key of this.answeredQuestions) {
            if (key.startsWith(`${roomId}_`)) {
                this.answeredQuestions.delete(key);
            }
        }
    }

    cleanup() {
        this.answerTimeouts.forEach((timeoutData) => {
            clearTimeout(timeoutData.timeoutId);
        });
        this.answerTimeouts.clear();
        this.answeredQuestions.clear();
    }

    createPlayerData() {
        return {
            name: this.name,
            username: this.name,
            avatar: this.avatar,
            userId: this.userId,
            ready: true,
            connected: true,
            isHost: false,
            score: 0,
            answer: '',
            winner: false,
            consecutiveCorrect: 0,
            isComputer: true
        };
    }
}

export { OPPONENT_NAMES, OPPONENT_AVATARS, COMPUTER_MIN_ANSWER_TIME, COMPUTER_MAX_ANSWER_TIME };
export default ComputerOpponent;
