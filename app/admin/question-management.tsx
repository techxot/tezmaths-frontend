import { Ionicons } from "@expo/vector-icons";
import * as DocumentPicker from "expo-document-picker";
import * as FileSystem from "expo-file-system";
import { onAuthStateChanged, User } from "firebase/auth";
import {
  get,
  push,
  ref,
  remove,
  runTransaction,
  serverTimestamp,
  update,
} from "firebase/database";
import { API_URL } from "../../utils/apiConfig";
import {
  formatLevels,
  parseLevelRange,
  QuestionBank,
  questionBankApi,
} from "../../utils/questionBankApi";
import {
  checkSheetSize,
  MAX_SHEET_MB,
  MAX_SHEET_QUESTIONS,
  parseQuestionSheet,
} from "../../utils/questionSheet";
import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  RefreshControl,
  ScrollView,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { auth, database } from "../../firebase/firebaseConfig";
import { useTheme } from "../../contexts/ThemeContext";

interface Question {
  questionText: string;
  points: number;
  correctAnswer: string;
  explanation?: string;
  timeLimit: number;
  answerType: "manual";
}

interface QuizConfig {
  level: number;
  displayQuestions?: number;
}

export default function QuestionManagement() {
  const { isDark } = useTheme();
  const [level, setLevel] = useState("");
  const [toLevel, setToLevel] = useState("");
  const [sharedBanks, setSharedBanks] = useState<QuestionBank[]>([]);
  const [sharedBanksError, setSharedBanksError] = useState("");
  const [editingBankId, setEditingBankId] = useState("");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [loading, setLoading] = useState(false);
  const [existingQuizzes, setExistingQuizzes] = useState<any[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);

  const [maxDisplayQuestions, setMaxDisplayQuestions] = useState("20");
  const [autoGenMaxDisplay, setAutoGenMaxDisplay] = useState("20");
  const [viewQuestionsModal, setViewQuestionsModal] = useState(false);
  const [currentQuizQuestions, setCurrentQuizQuestions] = useState<Question[]>(
    []
  );
  const [editMaxDisplayModal, setEditMaxDisplayModal] = useState(false);
  const [currentQuizId, setCurrentQuizId] = useState("");
  const [newMaxDisplay, setNewMaxDisplay] = useState("");

  type TabType = "create" | "auto-generate" | "existing";
  const [activeTab, setActiveTab] = useState<TabType>("create");

  const [autoGenModal, setAutoGenModal] = useState(false);
  const [autoGenLevel, setAutoGenLevel] = useState("");
  const [autoGenCount, setAutoGenCount] = useState("");

  // Quizzes are drawn in pages, because drawing them all at once is slow.
  const EXISTING_PAGE_SIZE = 15;
  const [visibleQuizCount, setVisibleQuizCount] = useState(EXISTING_PAGE_SIZE);

  // Create tab: draw one page of question cards at a time. Drawing a whole
  // imported sheet (4 inputs per question) froze the app.
  const QUESTIONS_PER_PAGE = 10;
  const [questionPage, setQuestionPage] = useState(0);
  const lastQuestionPage = Math.max(0, Math.ceil(questions.length / QUESTIONS_PER_PAGE) - 1);
  const currentQuestionPage = Math.min(questionPage, lastQuestionPage);
  const firstQuestionIndex = currentQuestionPage * QUESTIONS_PER_PAGE;

  const instructionsText = `The Excel file needs these columns:
• Question Text
• Correct Answer
• Explanation (optional)
• Time Limit (optional)

Limit: ${MAX_SHEET_MB} MB and ${MAX_SHEET_QUESTIONS} questions per file.`;

  // Authentication state listener
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      setCurrentUser(user);
      if (user) {
        await checkAdminStatus(user);
      } else {
        setIsAdmin(false);
        setExistingQuizzes([]);
      }
    });
    return () => unsubscribe();
  }, []);

  // Fetch quizzes when admin status is confirmed
  useEffect(() => {
    if (isAdmin) {
      fetchExistingQuizzes();
      fetchSharedBanks();
    }
  }, [isAdmin]);

  const checkAdminStatus = async (user: User) => {
    try {
      const tokenResult = await user.getIdTokenResult();
      const adminStatus = tokenResult.claims.admin === true;
      setIsAdmin(adminStatus);
      if (!adminStatus) {
        Alert.alert(
          "Access Denied",
          "Admin privileges required to access this feature"
        );
      }
    } catch (error) {
      // console.error("Error checking admin status:", error);
      setIsAdmin(false);
    }
  };

  const fetchExistingQuizzes = async () => {
    try {
      // OPTIMIZED: Fetch only quiz metadata (level keys + shallow quiz info).
      // The DB is structured as /quizzes/{level}/{quizId}/...
      // We first read quizLevels to know which levels exist, then fetch per level.
      const quizLevelsSnap = await get(ref(database, "quizLevels"));
      let levels: number[] = [];
      if (quizLevelsSnap.exists()) {
        // Firebase may return numeric keys as an array, so read level numbers from the keys.
        const levelsData = quizLevelsSnap.val();
        if (levelsData && typeof levelsData === "object") {
          levels = Object.keys(levelsData)
            .filter((k) => !!(levelsData as any)[k])
            .map(Number)
            .filter((n) => !isNaN(n) && n > 0);
        }
      }
      // Fallback: scan every level the API supports (1-100) if quizLevels is empty
      if (levels.length === 0) {
        levels = Array.from({ length: 100 }, (_, i) => i + 1);
      }
      levels.sort((a, b) => a - b);

      // Fetch each level in parallel (~400KB per level instead of 9MB total)
      const quizzes: any[] = [];
      const fetches = levels.map(async (level) => {
        const levelSnap = await get(ref(database, `quizzes/${level}`));
        if (!levelSnap.exists()) return;
        levelSnap.forEach((childSnapshot) => {
          const quizData = childSnapshot.val();
          const rawQ = quizData.questions;
          const questionArray: Question[] = Array.isArray(rawQ)
            ? rawQ
            : (rawQ && typeof rawQ === "object" ? Object.values(rawQ) : []);
          quizzes.push({
            id: `${level}/${childSnapshot.key}`,
            level: level,
            points: quizData.points,
            maxDisplayQuestions: quizData.maxDisplayQuestions || 20,
            autoGenerated: quizData.autoGenerated || false,
            createdAt: quizData.createdAt,
            questionCount: questionArray.length,
            questions: questionArray,
          });
        });
      });
      await Promise.all(fetches);

      if (quizzes.length === 0) {
        setExistingQuizzes([]);
        return;
      }
      setExistingQuizzes(quizzes.sort((a, b) => b.level - a.level || (b.createdAt || 0) - (a.createdAt || 0)));
    } catch (error: any) {
      if (error.code === "PERMISSION_DENIED") {
        Alert.alert(
          "Permission Denied",
          "You don't have admin privileges to access quizzes"
        );
        setIsAdmin(false);
      } else {
        Alert.alert("Error", "Failed to load quizzes. Please try again.");
      }
    }
  };

  const fetchSharedBanks = async () => {
    try {
      setSharedBanks(await questionBankApi.list());
      setSharedBanksError("");
    } catch (error: any) {
      setSharedBanksError(`Could not load question sheets: ${error.message}`);
    }
  };

  const confirmAction = (title: string, message: string, confirmText: string) =>
    new Promise<boolean>((resolve) => {
      Alert.alert(
        title,
        message,
        [
          { text: "Cancel", style: "cancel", onPress: () => resolve(false) },
          { text: confirmText, onPress: () => resolve(true) },
        ],
        { cancelable: true, onDismiss: () => resolve(false) }
      );
    });

  // A level on a shared sheet ignores its own quizzes, so giving it one means
  // disconnecting it first. Checks the server, since the list on screen may be old.
  const checkSharedLevel = async (levelNum: number, message: string) => {
    const bank = (await questionBankApi.list()).find((b) => b.levels.includes(levelNum));
    if (!bank) return { proceed: true, linked: false };
    const proceed = await confirmAction(
      "Level Uses a Question Sheet",
      `Level ${levelNum} uses the sheet shared by Levels ${formatLevels(bank.levels)}. ` +
      `Continuing disconnects only Level ${levelNum} from it. ${message}`,
      "Continue"
    );
    return { proceed, linked: true };
  };

  // Clears the level's caches, and lists the level for users when a quiz was just added.
  const syncLevelAfterChange = async (levelNum: number, registerLevel = false) => {
    if (!levelNum || isNaN(levelNum)) return;
    if (registerLevel) {
      try {
        // Add-only: never remove a level here, or a gap would hide all later levels.
        await update(ref(database, "quizLevels"), { [levelNum]: true });
      } catch { }
    }
    try {
      const idToken = await auth.currentUser?.getIdToken();
      const headers = { "Authorization": `Bearer ${idToken}` };
      await Promise.all([
        fetch(`${API_URL}/api/quizzes/invalidate/${levelNum}`, { method: "POST", headers }),
        fetch(`${API_URL}/api/content/invalidate/quizLevels`, { method: "POST", headers }),
      ]);
    } catch { }
  };

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    Promise.all([fetchExistingQuizzes(), fetchSharedBanks()]).finally(() => setRefreshing(false));
  }, []);

  const handleAutoGenerate = async () => {
    if (!autoGenLevel || !autoGenCount) {
      Alert.alert("Error", "Please enter both level and question count");
      return;
    }

    const levelNum = parseInt(autoGenLevel);
    const countNum = parseInt(autoGenCount);

    setLoading(true);
    try {
      const shared = await checkSharedLevel(
        levelNum,
        "It will use only the newly generated questions."
      );
      if (!shared.proceed) return;

      // Read only quizzes for this level (level-keyed structure: /quizzes/{level}/{quizId})
      const levelSnap = await get(ref(database, `quizzes/${levelNum}`));

      if (levelSnap.exists()) {
        // Remove ALL existing quizzes with same level
        const removePromises: Promise<void>[] = [];
        levelSnap.forEach((child) => {
          removePromises.push(remove(ref(database, `quizzes/${levelNum}/${child.key}`)));
        });
        if (removePromises.length > 0) {
          await Promise.all(removePromises);
          // Decrement counter by number removed
          runTransaction(ref(database, "_counts/quizzes"), (current) => Math.max(0, (current || 0) - removePromises.length)).catch(() => {});
        }
      }

      const generatedQuestions: Question[] = generateUniqueQuestions(levelNum, countNum);

      const pointsPerQuestion = levelNum;
      const totalPoints = countNum * pointsPerQuestion;

      const quizData = {
        level: levelNum,
        points: totalPoints,
        maxDisplayQuestions: parseInt(autoGenMaxDisplay) || 20,
        questions: generatedQuestions.map((q) => ({
          questionText: q.questionText,
          correctAnswer: q.correctAnswer,
          answerType: "manual",
          explanation: q.explanation || "",
          point: pointsPerQuestion,
          timeLimit: q.timeLimit || 30,
        })),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        autoGenerated: true,
      };

      await push(ref(database, `quizzes/${levelNum}`), quizData);

      // Update quiz counter (avoids full node download for dashboard stats)
      runTransaction(ref(database, "_counts/quizzes"), (current) => (current || 0) + 1).catch(() => {});

      // Register level + invalidate server caches for this level
      await syncLevelAfterChange(levelNum, true);
      if (shared.linked) await questionBankApi.unlinkLevel(levelNum);

      Alert.alert(
        "Success",
        `Generated ${countNum} questions for level ${levelNum}!`
      );

      setAutoGenLevel("");
      setAutoGenCount("");
      fetchExistingQuizzes();
      fetchSharedBanks();
    } catch (error: any) {
      // console.error("Error generating questions:", error);
      Alert.alert("Error", `Failed to generate questions: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Function to view questions in modal
  const handleViewQuestions = (questions: Question[]) => {
    setCurrentQuizQuestions(questions);
    setViewQuestionsModal(true);
  };

  // Random integer in [min, max] (inclusive)
  const randInt = (min: number, max: number) =>
    Math.floor(Math.random() * (Math.max(max, min) - min + 1)) + min;

  // Generates one question, mixing small, medium and large numbers for variety.
  const generateMathQuestion = (level: number, forcedOp?: string): Question => {
    const operations = ["+", "-", "*", "/"];
    const operation = forcedOp || operations[randInt(0, operations.length - 1)];

    const maxNum = Math.max(10, level * 50);
    // Pick a random size band for each question for variety
    const band = () => {
      const r = Math.random();
      if (r < 0.3) return [Math.max(2, Math.floor(maxNum * 0.1)), Math.floor(maxNum * 0.4)];
      if (r < 0.7) return [Math.floor(maxNum * 0.4), Math.floor(maxNum * 0.75)];
      return [Math.floor(maxNum * 0.75), maxNum];
    };
    // Small multiplier/divisor grows slowly with level (2..12 at low levels, up to ~level+12)
    const smallMax = Math.max(9, Math.min(12 + level, Math.floor(maxNum * 0.1)));

    let num1: number, num2: number, answer: number, questionText: string, explanation: string;

    switch (operation) {
      case "-": {
        const [a, b] = band();
        num1 = randInt(a, b);
        num2 = randInt(1, Math.max(1, num1 - 1));
        answer = num1 - num2;
        questionText = `${num1} - ${num2}`;
        explanation = `${num1} minus ${num2} equals ${answer}.`;
        break;
      }
      case "*": {
        const [a, b] = band();
        num1 = randInt(a, b);
        num2 = randInt(2, smallMax);
        if (Math.random() < 0.5) [num1, num2] = [num2, num1];
        answer = num1 * num2;
        questionText = `${num1} × ${num2}`;
        explanation = `${num1} times ${num2} equals ${answer}.`;
        break;
      }
      case "/": {
        num2 = randInt(2, smallMax);
        const [a, b] = band();
        const quotient = Math.max(2, randInt(Math.floor(a / num2), Math.floor(b / num2)));
        num1 = num2 * quotient;
        answer = quotient;
        questionText = `${num1} ÷ ${num2}`;
        explanation = `${num1} divided by ${num2} equals ${answer}.`;
        break;
      }
      case "+":
      default: {
        const [a1, b1] = band();
        const [a2, b2] = band();
        num1 = randInt(a1, b1);
        num2 = randInt(a2, b2);
        answer = num1 + num2;
        questionText = `${num1} + ${num2}`;
        explanation = `${num1} plus ${num2} equals ${answer}.`;
      }
    }

    return {
      questionText,
      correctAnswer: answer.toString(),
      answerType: "manual",
      explanation,
      timeLimit: 30,
      points: 0,
    };
  };

  // Generates `count` unique questions spread evenly across the 4 operations.
  const generateUniqueQuestions = (level: number, count: number): Question[] => {
    const ops = ["+", "-", "*", "/"];
    const seen = new Set<string>();
    const result: Question[] = [];
    let opQueue: string[] = [];
    let attempts = 0;
    while (result.length < count && attempts < count * 50) {
      attempts++;
      if (opQueue.length === 0) {
        opQueue = [...ops].sort(() => Math.random() - 0.5);
      }
      const op = opQueue[0];
      const q = generateMathQuestion(level, op);
      if (seen.has(q.questionText)) continue; // duplicate — try again
      seen.add(q.questionText);
      opQueue.shift();
      result.push(q);
    }
    return result;
  };

  const handleDeleteQuiz = async (quizId: string) => {
    if (!currentUser || !isAdmin) {
      Alert.alert("Error", "Admin authentication required");
      return;
    }

    Alert.alert(
      "Confirm Delete",
      "Are you sure you want to delete this quiz?",
      [
        {
          text: "Cancel",
          style: "cancel",
        },
        {
          text: "Delete",
          style: "destructive",
          onPress: async () => {
            try {
              // quizId is now "{level}/{quizKey}" format
              const quizRef = ref(database, `quizzes/${quizId}`);
              await remove(quizRef);
              // Update quiz counter
              runTransaction(ref(database, "_counts/quizzes"), (current) => Math.max(0, (current || 0) - 1)).catch(() => {});
              // Clear caches so deleted questions stop showing to users
              await syncLevelAfterChange(Number(quizId.split("/")[0]));
              await fetchExistingQuizzes();
              Alert.alert("Success", "Quiz deleted successfully");
            } catch (error: any) {
              // console.error("Error deleting quiz:", error);
              Alert.alert("Error", `Failed to delete quiz: ${error.message}`);
            }
          },
        },
      ]
    );
  };

  const pickFile = async () => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        type: [
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
          "application/vnd.ms-excel",
        ],
        copyToCacheDirectory: true,
      });

      if (!res.canceled && res.assets && res.assets.length > 0) {
        const file = res.assets[0];
        const sizeError = checkSheetSize(file.size);
        if (sizeError) {
          Alert.alert("File Too Large", sizeError);
          return;
        }
        await parseExcelFile(file.uri);
      }
    } catch (err) {
      // console.error("Error picking file:", err);
      Alert.alert("Error", "Failed to pick Excel file. Please try again.");
    }
  };

  const parseExcelFile = async (uri: string) => {
    try {
      const fileContent = await FileSystem.readAsStringAsync(uri, {
        encoding: FileSystem.EncodingType.Base64,
      });

      if (!fileContent) {
        throw new Error("File content is empty");
      }

      const newQuestions: Question[] = parseQuestionSheet(fileContent).map((q) => ({
        ...q,
        points: 0,
        answerType: "manual",
      }));

      setQuestionPage(0);
      setQuestions((prev) => [...prev, ...newQuestions]);

      Alert.alert(
        "Success",
        `Imported ${newQuestions.length} question${newQuestions.length > 1 ? "s" : ""
        } from Excel file!`
      );
    } catch (error) {
      // console.error("Error parsing Excel file:", error);

      let errorMessage = "Failed to parse Excel file. ";
      if (error instanceof Error) {
        errorMessage += error.message;
      } else {
        errorMessage += "Please check the file format and try again.";
      }
      Alert.alert("Import Error", errorMessage);
    }
  };

  const addNewQuestion = () => {
    const newQuestion: Question = {
      questionText: "",
      points: 0,
      correctAnswer: "",
      answerType: "manual",
      explanation: "",
      timeLimit: 30,
    };
    setQuestions((prevQuestions) => [...prevQuestions, newQuestion]);
    setQuestionPage(Math.floor(questions.length / QUESTIONS_PER_PAGE));
  };

  const updateQuestion = (index: number, field: keyof Question, value: any) => {
    setQuestions((prevQuestions) => {
      const updatedQuestions = [...prevQuestions];
      updatedQuestions[index] = {
        ...updatedQuestions[index],
        [field]: value,
      };
      return updatedQuestions;
    });
  };

  const renderQuestionCard = (question: Question, index: number) => (
    <View
      key={index}
      className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4 border border-gray-200 dark:border-dark-border"
    >
      <View className="flex-row justify-between items-center mb-3">
        <Text className="text-base font-medium text-gray-800 dark:text-gray-100">
          Question {index + 1}
        </Text>
        <TouchableOpacity
          className="bg-red-50 p-1 rounded"
          onPress={() => removeQuestion(index)}
        >
          <Text className="text-red-500 font-bold text-lg">×</Text>
        </TouchableOpacity>
      </View>

      <View className="space-y-3">
        <View>
          <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">Question Text</Text>
          <TextInput
            placeholderTextColor="#6B7280"
            className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3 text-gray-800 dark:text-gray-100"
            placeholder="Enter your question here..."
            value={question.questionText}
            onChangeText={(text) => updateQuestion(index, "questionText", text)}
            multiline
            textAlignVertical="top"
            style={{ minHeight: 60 }}
          />
        </View>

        <View>
          <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">Correct Answer</Text>
          <TextInput
            placeholderTextColor="#6B7280"
            className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3 text-gray-800 dark:text-gray-100"
            placeholder="Enter the correct answer"
            value={question.correctAnswer}
            onChangeText={(text) =>
              updateQuestion(index, "correctAnswer", text)
            }
          />
        </View>

        <View>
          <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">
            Explanation (Optional)
          </Text>
          <TextInput
            placeholderTextColor="#6B7280"
            className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3 text-gray-800 dark:text-gray-100"
            placeholder="Explain the answer..."
            value={question.explanation}
            onChangeText={(text) => updateQuestion(index, "explanation", text)}
            multiline
            textAlignVertical="top"
            style={{ minHeight: 50 }}
          />
        </View>

        <View>
          <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">
            Time Limit (seconds)
          </Text>
          <TextInput
            placeholderTextColor="#6B7280"
            className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3 text-gray-800 dark:text-gray-100"
            placeholder="30"
            value={question.timeLimit.toString()}
            keyboardType="numeric"
            onChangeText={(text) =>
              updateQuestion(index, "timeLimit", parseInt(text || "30"))
            }
          />
        </View>
      </View>
    </View>
  );

  const removeQuestion = (index: number) => {
    setQuestions((prevQuestions) =>
      prevQuestions.filter((_, i) => i !== index)
    );
  };

  const handleClearQuestions = async () => {
    const proceed = await confirmAction(
      "Clear Questions",
      "Remove all questions from this form? Saved quizzes are not affected.",
      "Clear"
    );
    if (proceed) setQuestions([]);
  };

  const handleAddQuiz = async () => {
    if (!currentUser || !isAdmin) {
      Alert.alert("Error", "Admin authentication required");
      return;
    }

    const range = parseLevelRange(level, toLevel);
    if ("error" in range) {
      Alert.alert("Validation Error", range.error);
      return;
    }
    if (!areQuestionsValid()) return;
    if (range.to > range.from) {
      await handleAddSharedSheet(range.from, range.to);
      return;
    }

    setLoading(true);
    try {
      const levelNum = range.from;
      const shared = await checkSharedLevel(
        levelNum,
        "It will use this quiz plus any quizzes it had before."
      );
      if (!shared.proceed) return;

      const pointsPerQuestion = levelNum;
      const totalPoints = questions.length * pointsPerQuestion;

      const quizData = {
        level: levelNum,
        points: totalPoints,
        maxDisplayQuestions: parseInt(maxDisplayQuestions) || 20,
        questions: questions.map((q) => ({
          questionText: q.questionText,
          correctAnswer: q.correctAnswer,
          answerType: "manual",
          explanation: q.explanation || "",
          point: pointsPerQuestion,
          timeLimit: q.timeLimit || 30,
        })),
        updatedAt: serverTimestamp(),
        createdAt: serverTimestamp(),
      };

      await push(ref(database, `quizzes/${levelNum}`), quizData);

      // Update quiz counter
      runTransaction(ref(database, "_counts/quizzes"), (current) => (current || 0) + 1).catch(() => {});

      // Register level + invalidate server caches so users see it right away
      await syncLevelAfterChange(levelNum, true);
      if (shared.linked) await questionBankApi.unlinkLevel(levelNum);

      Alert.alert(
        "Success",
        `Quiz created successfully!\nLevel: ${levelNum}\nQuestions: ${questions.length}`
      );
      resetForm();
      fetchExistingQuizzes();
      fetchSharedBanks();
    } catch (error: any) {
      // console.error("Error saving quiz:", error);
      Alert.alert("Error", `Failed to save quiz: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  // Saves the sheet once and links every level in the range to it.
  const handleAddSharedSheet = async (from: number, to: number) => {
    const proceed = await confirmAction(
      "Save Question Sheet",
      `Levels ${from}–${to} will all use these ${questions.length} questions ` +
      "instead of their current ones.",
      "Save"
    );
    if (!proceed) return;

    setLoading(true);
    try {
      const bank = await questionBankApi.create({
        fromLevel: from,
        toLevel: to,
        maxDisplayQuestions: parseInt(maxDisplayQuestions) || 20,
        questions: questions.map((q) => ({
          questionText: q.questionText,
          correctAnswer: q.correctAnswer,
          explanation: q.explanation || "",
          timeLimit: q.timeLimit || 30,
        })),
      });
      Alert.alert(
        "Success",
        `Sheet saved for Levels ${formatLevels(bank.levels)}.\nQuestions: ${bank.questionCount}`
      );
      resetForm();
      fetchSharedBanks();
    } catch (error: any) {
      Alert.alert("Error", `Failed to save sheet: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const handleViewSharedSheet = async (bankId: string) => {
    try {
      const bankQuestions = await questionBankApi.getQuestions(bankId);
      handleViewQuestions(
        bankQuestions.map((q) => ({ ...q, points: 0, answerType: "manual" as const }))
      );
    } catch (error: any) {
      Alert.alert("Error", `Failed to load questions: ${error.message}`);
    }
  };

  const handleDeleteSharedSheet = async (bank: QuestionBank) => {
    const proceed = await confirmAction(
      "Delete Question Sheet",
      `Levels ${formatLevels(bank.levels)} will go back to their own quizzes. ` +
      "Any of them without its own quiz will have no questions. This cannot be undone.",
      "Delete"
    );
    if (!proceed) return;
    try {
      await questionBankApi.remove(bank.id);
      Alert.alert("Success", "Question sheet deleted");
    } catch (error: any) {
      Alert.alert("Error", `Failed to delete question sheet: ${error.message}`);
    }
    fetchSharedBanks();
  };

  const validateQuestionFields = (question: Question) => {
    if (!question.questionText.trim()) {
      return false;
    }
    if (!question.correctAnswer.trim()) {
      return false;
    }
    return true;
  };

  const areQuestionsValid = () => {
    if (questions.length === 0) {
      Alert.alert("Validation Error", "You must add at least one question");
      return false;
    }
    for (let i = 0; i < questions.length; i++) {
      if (!validateQuestionFields(questions[i])) {
        setQuestionPage(Math.floor(i / QUESTIONS_PER_PAGE));
        Alert.alert(
          "Validation Error",
          `Please check Question ${i + 1}:\n` +
          "- Question text is required\n" +
          "- Correct answer is required"
        );
        return false;
      }
    }
    return true;
  };

  const resetForm = () => {
    setLevel("");
    setToLevel("");
    setQuestions([]);
  };

  const handleUpdateMaxDisplay = async () => {
    if (!newMaxDisplay) {
      Alert.alert("Error", "Please enter max display value");
      return;
    }

    const displayNum = parseInt(newMaxDisplay);
    if (isNaN(displayNum) || displayNum < 1) {
      Alert.alert("Error", "Invalid max display value");
      return;
    }

    setLoading(true);
    try {
      if (editingBankId) {
        await questionBankApi.updateMaxDisplay(editingBankId, displayNum);
        fetchSharedBanks();
      } else {
        const quizRef = ref(database, `quizzes/${currentQuizId}`);
        await update(quizRef, {
          maxDisplayQuestions: displayNum,
          updatedAt: serverTimestamp(),
        });
        await syncLevelAfterChange(Number(currentQuizId.split("/")[0]));
        fetchExistingQuizzes();
      }

      Alert.alert("Success", `Max display questions updated to ${displayNum}`);
      setEditMaxDisplayModal(false);
    } catch (error) {
      // console.error("Error updating max display:", error);
      Alert.alert("Error", `Failed to update: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const openEditMaxDisplay = (quizId: string, currentValue: number) => {
    setEditingBankId("");
    setCurrentQuizId(quizId);
    setNewMaxDisplay(currentValue.toString());
    setEditMaxDisplayModal(true);
  };

  const openEditBankMaxDisplay = (bank: QuestionBank) => {
    setEditingBankId(bank.id);
    setNewMaxDisplay(bank.maxDisplayQuestions.toString());
    setEditMaxDisplayModal(true);
  };

  // Points per question = level, so one sheet is worth a different total on each level.
  const sharedSheetStats = (bank: QuestionBank): [string, string | number][] => {
    const low = Math.min(...bank.levels);
    const high = Math.max(...bank.levels);
    const span = (perLevel: number) =>
      low === high ? `${low * perLevel}` : `${low * perLevel}–${high * perLevel} (by level)`;
    return [
      ["Total Points", span(bank.questionCount)],
      ["Questions", bank.questionCount],
      ["Points per Q", span(1)],
      ["Max Display", bank.maxDisplayQuestions],
    ];
  };

  const formRange = parseLevelRange(level, toLevel);
  const isRangeUpload = !("error" in formRange) && formRange.to > formRange.from;
  const saveTarget =
    "error" in formRange
      ? ""
      : isRangeUpload
        ? ` to Levels ${formRange.from}–${formRange.to}`
        : ` to Level ${formRange.from}`;
  const saveLabel = `Save ${questions.length} Question${questions.length === 1 ? "" : "s"}${saveTarget}`;
  const sharedLevels = new Set(sharedBanks.flatMap((b) => b.levels));

  if (!currentUser) {
    return (
      <View className="flex-1 bg-gray-50 dark:bg-dark-bg justify-center items-center">
        <ActivityIndicator size="large" color="#3B82F6" />
        <Text className="text-gray-600 dark:text-gray-300 mt-4 text-base">
          Checking authentication...
        </Text>
      </View>
    );
  }

  if (!isAdmin) {
    return (
      <View className="flex-1 bg-gray-50 dark:bg-dark-bg justify-center items-center p-6">
        <View className="bg-white dark:bg-dark-surface rounded-xl p-6">
          <Text className="text-xl font-bold text-red-500 mb-3 text-center">
            Access Denied
          </Text>
          <Text className="text-gray-600 dark:text-gray-300 text-center">
            You need admin privileges to access the question management system.
          </Text>
        </View>
      </View>
    );
  }

  return (
    <View className="flex-1 bg-gray-50 dark:bg-dark-bg">
      <ScrollView
        className="flex-1 px-4 py-4"
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#F97316" colors={["#F97316"]} progressBackgroundColor={isDark ? "#25253A" : "#ffffff"} />
        }
        showsVerticalScrollIndicator={false}
      >
        {/* Header */}
        <View className="bg-white dark:bg-dark-surface py-4 mb-4 rounded-xl">
          <Text className="text-xl font-bold text-center text-gray-800 dark:text-gray-100">
            Quiz Management
          </Text>
        </View>

        {/* Tab Navigation */}
        <View className="flex-row mb-4 bg-white dark:bg-dark-surface rounded-xl p-1">
          <TouchableOpacity
            className={`flex-1 py-3 rounded-lg mx-1 ${activeTab === "create" ? "bg-primary" : "bg-gray-100 dark:bg-gray-700"
              }`}
            onPress={() => setActiveTab("create")}
          >
            <Text
              className={`text-center font-medium ${activeTab === "create" ? "text-white" : "text-gray-600 dark:text-gray-300"
                }`}
            >
              Create
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            className={`flex-1 py-3 rounded-lg mx-1 ${activeTab === "auto-generate" ? "bg-primary" : "bg-gray-100 dark:bg-gray-700"
              }`}
            onPress={() => setActiveTab("auto-generate")}
          >
            <Text
              className={`text-center font-medium ${activeTab === "auto-generate" ? "text-white" : "text-gray-600 dark:text-gray-300"
                }`}
            >
              Auto Generate
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            className={`flex-1 py-3 rounded-lg mx-1 ${activeTab === "existing" ? "bg-primary" : "bg-gray-100 dark:bg-gray-700"
              }`}
            onPress={() => { setVisibleQuizCount(EXISTING_PAGE_SIZE); setActiveTab("existing"); }}
          >
            <Text
              className={`text-center font-medium ${activeTab === "existing" ? "text-white" : "text-gray-600 dark:text-gray-300"
                }`}
            >
              Existing
            </Text>
          </TouchableOpacity>
        </View>

        {/* Create Quiz Tab */}
        {activeTab === "create" && (
          <View className="mb-8">
            <View className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4">
              <Text className="text-lg font-bold text-gray-800 dark:text-gray-100 mb-3">
                Create New Quiz
              </Text>

              <View className="space-y-4">
                {/* Level Input */}
                <View>
                  <View className="flex-row" style={{ gap: 12 }}>
                    <View className="flex-1">
                      <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">From Level</Text>
                      <TextInput
                        placeholderTextColor="#6B7280"
                        className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3 text-gray-800 dark:text-gray-100"
                        placeholder="e.g. 1"
                        value={level}
                        onChangeText={setLevel}
                        keyboardType="numeric"
                      />
                    </View>
                    <View className="flex-1">
                      <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">To Level (optional)</Text>
                      <TextInput
                        placeholderTextColor="#6B7280"
                        className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3 text-gray-800 dark:text-gray-100"
                        placeholder="e.g. 5"
                        value={toLevel}
                        onChangeText={setToLevel}
                        keyboardType="numeric"
                      />
                    </View>
                  </View>
                  <Text className="text-gray-500 dark:text-gray-400 text-xs mt-1">
                    {isRangeUpload
                      ? "All levels in this range will share one sheet. Save the same range again to replace it."
                      : "Leave To Level empty to add a quiz to one level only."}
                    {" "}Points per question = level value.
                  </Text>
                </View>

                {/* Max Display Questions */}
                <View>
                  <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">
                    Max Questions to Display
                  </Text>
                  <TextInput
                    placeholderTextColor="#6B7280"
                    className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3 text-gray-800 dark:text-gray-100"
                    placeholder="Enter number (default: 20)"
                    value={maxDisplayQuestions}
                    onChangeText={setMaxDisplayQuestions}
                    keyboardType="numeric"
                  />
                </View>

                {/* Points Summary */}
                <View className="bg-primary/5 p-3 rounded-lg">
                  <Text className="font-medium text-primary mb-1">
                    Quiz Summary
                  </Text>
                  <View className="flex-row justify-between mb-1">
                    <Text className="text-primary">Questions:</Text>
                    <Text className="text-primary font-medium">
                      {questions.length}
                    </Text>
                  </View>
                  <View className="flex-row justify-between mb-1">
                    <Text className="text-primary">Level:</Text>
                    <Text className="text-primary font-medium">
                      {isRangeUpload ? `${formRange.from}–${formRange.to}` : level || "0"}
                    </Text>
                  </View>
                  {!isRangeUpload && (
                    <View className="flex-row justify-between">
                      <Text className="text-primary">Total Points:</Text>
                      <Text className="text-primary font-medium">
                        {questions.length * (level ? parseInt(level) : 0)}
                      </Text>
                    </View>
                  )}
                </View>
              </View>
            </View>

            {/* Questions Section */}
            <View className="mb-4">
              <View className="flex-row justify-between items-center mb-3">
                <Text className="text-base font-medium text-gray-800 dark:text-gray-100">
                  Questions ({questions.length})
                </Text>
                <View className="flex-row items-center">
                  {questions.length > 0 && (
                    <TouchableOpacity
                      className="py-2 px-3 mr-1"
                      onPress={handleClearQuestions}
                      disabled={loading}
                    >
                      <Text className="text-red-500 font-medium">Clear</Text>
                    </TouchableOpacity>
                  )}
                  <TouchableOpacity
                    className="bg-primary py-2 px-3 rounded-lg"
                    onPress={addNewQuestion}
                  >
                    <Text className="text-white font-medium">+ Add Question</Text>
                  </TouchableOpacity>
                </View>
              </View>

              {questions
                .slice(firstQuestionIndex, firstQuestionIndex + QUESTIONS_PER_PAGE)
                .map((question, i) => renderQuestionCard(question, firstQuestionIndex + i))}

              {lastQuestionPage > 0 && (
                <View className="flex-row justify-between items-center">
                  <TouchableOpacity
                    className={`w-28 bg-white dark:bg-dark-surface border border-primary rounded-xl py-3 ${currentQuestionPage === 0 ? "opacity-40" : ""}`}
                    onPress={() => setQuestionPage(currentQuestionPage - 1)}
                    disabled={currentQuestionPage === 0}
                  >
                    <Text className="text-primary text-center font-medium">Previous</Text>
                  </TouchableOpacity>
                  <Text className="text-sm text-gray-600 dark:text-gray-300">
                    {firstQuestionIndex + 1}–
                    {Math.min(firstQuestionIndex + QUESTIONS_PER_PAGE, questions.length)} of {questions.length}
                  </Text>
                  <TouchableOpacity
                    className={`w-28 bg-white dark:bg-dark-surface border border-primary rounded-xl py-3 ${currentQuestionPage === lastQuestionPage ? "opacity-40" : ""}`}
                    onPress={() => setQuestionPage(currentQuestionPage + 1)}
                    disabled={currentQuestionPage === lastQuestionPage}
                  >
                    <Text className="text-primary text-center font-medium">Next</Text>
                  </TouchableOpacity>
                </View>
              )}

              {questions.length === 0 && (
                <View className="bg-white dark:bg-dark-surface rounded-xl p-5 border border-dashed border-gray-300 dark:border-dark-border items-center">
                  <Text className="text-gray-500 dark:text-gray-400 text-center">
                    No questions added yet
                  </Text>
                  <Text className="text-gray-400 text-xs mt-1">
                    Tap "Add Question" or import from Excel
                  </Text>
                </View>
              )}
            </View>

            {/* One main action at a time: pick a file, then save */}
            {questions.length === 0 ? (
              <View className="bg-primary/5 rounded-xl p-4 mb-4">
                <Text className="text-xs text-gray-600 dark:text-gray-300 mb-2">
                  {instructionsText}
                </Text>
                <TouchableOpacity
                  className="bg-primary py-3 rounded-lg items-center"
                  onPress={pickFile}
                >
                  <Text className="text-white font-medium">
                    Choose Excel File
                  </Text>
                </TouchableOpacity>
              </View>
            ) : (
              <TouchableOpacity
                className={`py-3 rounded-xl mb-4 items-center ${loading ? "bg-gray-400" : "bg-primary"
                  }`}
                onPress={handleAddQuiz}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text className="text-white font-medium text-base">
                    {saveLabel}
                  </Text>
                )}
              </TouchableOpacity>
            )}
          </View>
        )}

        {/* Auto Generate Tab */}
        {activeTab === "auto-generate" && (
          <View className="bg-white dark:bg-dark-surface rounded-xl p-4">
            <Text className="text-lg font-bold text-gray-800 dark:text-gray-100 mb-3">
              Auto Generate Questions
            </Text>

            <View className="space-y-4">
              <View>
                <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">Level</Text>
                <TextInput
                  placeholderTextColor="#6B7280"
                  className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3"
                  placeholder="Enter level"
                  value={autoGenLevel}
                  onChangeText={setAutoGenLevel}
                  keyboardType="numeric"
                />
              </View>

              <View>
                <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">
                  Number of Questions
                </Text>
                <TextInput
                  placeholderTextColor="#6B7280"
                  className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3"
                  placeholder="Enter number of questions"
                  value={autoGenCount}
                  onChangeText={setAutoGenCount}
                  keyboardType="numeric"
                />
              </View>

              <View>
                <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">
                  Max Questions to Display
                </Text>
                <TextInput
                  placeholderTextColor="#6B7280"
                  className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3"
                  placeholder="Enter number (default: 20)"
                  value={autoGenMaxDisplay}
                  onChangeText={setAutoGenMaxDisplay}
                  keyboardType="numeric"
                />
              </View>

              <View className="bg-primary/5 p-3 rounded-lg">
                <Text className="font-medium text-primary mb-1">Summary</Text>
                <View className="space-y-1">
                  <View className="flex-row justify-between">
                    <Text className="text-primary">Points per question:</Text>
                    <Text className="text-primary font-medium">
                      {autoGenLevel || "0"}
                    </Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-primary">Total points:</Text>
                    <Text className="text-primary font-medium">
                      {(parseInt(autoGenLevel) || 0) *
                        (parseInt(autoGenCount) || 0)}
                    </Text>
                  </View>
                </View>
              </View>

              <TouchableOpacity
                className={`py-3 rounded-lg items-center ${loading ? "bg-gray-400" : "bg-primary"
                  }`}
                onPress={handleAutoGenerate}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text className="text-white font-medium text-base">
                    Generate Questions
                  </Text>
                )}
              </TouchableOpacity>

              <Text className="text-gray-500 dark:text-gray-400 text-xs mt-1">
                Generates math questions (+, -, ×, ÷) with whole number results
              </Text>
            </View>
          </View>
        )}

        {/* Existing Quizzes Tab */}
        {activeTab === "existing" && (
          <View className="mb-8">
            <Text className="text-base font-medium text-gray-800 dark:text-gray-100 mb-3">
              Question Sheets (Multiple Levels): {sharedBanks.length}
            </Text>
            {sharedBanksError ? (
              <Text className="text-red-500 text-sm mb-3">{sharedBanksError}</Text>
            ) : null}
            {sharedBanks.map((bank) => (
              <View
                key={bank.id}
                className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4 border border-primary"
              >
                <Text className="text-base font-medium text-gray-800 dark:text-gray-100">
                  Levels {formatLevels(bank.levels)}
                </Text>
                <Text className="text-gray-500 dark:text-gray-400 text-xs mb-3">
                  Uploaded: {new Date(bank.createdAt).toLocaleDateString()}
                </Text>
                <View className="grid grid-cols-2 gap-2 mb-3">
                  {sharedSheetStats(bank).map(([label, value]) => (
                    <View key={label} className="bg-gray-50 dark:bg-gray-800 p-2 rounded">
                      <Text className="text-gray-500 dark:text-gray-400 text-xs">{label}</Text>
                      <Text className="font-medium text-sm text-gray-900 dark:text-gray-50">{value}</Text>
                    </View>
                  ))}
                </View>
                <View className="flex-row" style={{ gap: 8 }}>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    className="bg-primary rounded-lg flex-1 flex-row items-center justify-center"
                    style={{ height: 42, gap: 6 }}
                    onPress={() => handleViewSharedSheet(bank.id)}
                  >
                    <Ionicons name="eye-outline" size={16} color="#fff" />
                    <Text className="text-white text-sm font-semibold" numberOfLines={1}>View</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    className="bg-gray-500 dark:bg-gray-600 rounded-lg flex-1 flex-row items-center justify-center"
                    style={{ height: 42, gap: 6 }}
                    onPress={() => openEditBankMaxDisplay(bank)}
                  >
                    <Ionicons name="create-outline" size={16} color="#fff" />
                    <Text className="text-white text-sm font-semibold" numberOfLines={1}>Edit Max</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    activeOpacity={0.8}
                    className="bg-red-500 rounded-lg flex-1 flex-row items-center justify-center"
                    style={{ height: 42, gap: 6 }}
                    onPress={() => handleDeleteSharedSheet(bank)}
                  >
                    <Ionicons name="trash-outline" size={16} color="#fff" />
                    <Text className="text-white text-sm font-semibold" numberOfLines={1}>Delete</Text>
                  </TouchableOpacity>
                </View>
              </View>
            ))}

            <Text className="text-base font-medium text-gray-800 dark:text-gray-100 mb-3">
              Existing Quizzes ({existingQuizzes.length})
            </Text>

            <View className="bg-primary/5 rounded-lg p-3 mb-4">
              <Text className="text-sm text-primary">
                Note: You cannot edit individual questions in existing quizzes.
                Delete the quiz and create a new one or use auto-generate to
                regenerate.
              </Text>
            </View>

            {existingQuizzes.length === 0 ? (
              <View className="bg-white dark:bg-dark-surface rounded-xl p-5 border border-dashed border-gray-300 dark:border-dark-border items-center">
                <Text className="text-gray-500 dark:text-gray-400">No quizzes found</Text>
              </View>
            ) : (
              existingQuizzes.slice(0, visibleQuizCount).map((quiz) => (
                <View
                  key={quiz.id}
                  className="bg-white dark:bg-dark-surface rounded-xl p-4 mb-4 border border-gray-200 dark:border-dark-border"
                >
                  <View className="flex-row justify-between items-start mb-3">
                    <View>
                      <Text className="text-base font-medium text-gray-800 dark:text-gray-100">
                        Level {quiz.level} {quiz.autoGenerated ? "(Auto)" : ""}
                      </Text>
                      <Text className="text-gray-500 dark:text-gray-400 text-xs">
                        Created: {new Date(quiz.createdAt).toLocaleDateString()}
                      </Text>
                      {sharedLevels.has(quiz.level) && (
                        <Text className="text-orange-500 text-xs mt-1">
                          Not in use: this level uses a question sheet
                        </Text>
                      )}
                    </View>
                  </View>

                  <View className="grid grid-cols-2 gap-2 mb-3">
                    <View className="bg-gray-50 dark:bg-gray-800 p-2 rounded">
                      <Text className="text-gray-500 dark:text-gray-400 text-xs">
                        Total Points
                      </Text>
                      <Text className="font-medium text-sm text-gray-900 dark:text-gray-50">{quiz.points}</Text>
                    </View>
                    <View className="bg-gray-50 dark:bg-gray-800 p-2 rounded">
                      <Text className="text-gray-500 dark:text-gray-400 text-xs">Questions</Text>
                      <Text className="font-medium text-sm text-gray-900 dark:text-gray-50">
                        {quiz.questions?.length || 0}
                      </Text>
                    </View>
                    <View className="bg-gray-50 dark:bg-gray-800 p-2 rounded">
                      <Text className="text-gray-500 dark:text-gray-400 text-xs">
                        Points per Q
                      </Text>
                      <Text className="font-medium text-sm text-gray-900 dark:text-gray-50">{quiz.level}</Text>
                    </View>
                    <View className="bg-gray-50 dark:bg-gray-800 p-2 rounded">
                      <Text className="text-gray-500 dark:text-gray-400 text-xs">Max Display</Text>
                      <Text className="font-medium text-sm text-gray-900 dark:text-gray-50">
                        {quiz.maxDisplayQuestions || 20}
                      </Text>
                    </View>
                  </View>

                  <View className="flex-row" style={{ gap: 8 }}>
                    <TouchableOpacity
                      activeOpacity={0.8}
                      className="bg-primary rounded-lg flex-1 flex-row items-center justify-center"
                      style={{ height: 42, gap: 6 }}
                      onPress={() => handleViewQuestions(quiz.questions)}
                    >
                      <Ionicons name="eye-outline" size={16} color="#fff" />
                      <Text className="text-white text-sm font-semibold" numberOfLines={1}>View</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      className="bg-gray-500 dark:bg-gray-600 rounded-lg flex-1 flex-row items-center justify-center"
                      style={{ height: 42, gap: 6 }}
                      onPress={() =>
                        openEditMaxDisplay(
                          quiz.id,
                          quiz.maxDisplayQuestions || 20
                        )
                      }
                    >
                      <Ionicons name="create-outline" size={16} color="#fff" />
                      <Text className="text-white text-sm font-semibold" numberOfLines={1}>Edit Max</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                      activeOpacity={0.8}
                      className="bg-red-500 rounded-lg flex-1 flex-row items-center justify-center"
                      style={{ height: 42, gap: 6 }}
                      onPress={() => handleDeleteQuiz(quiz.id)}
                    >
                      <Ionicons name="trash-outline" size={16} color="#fff" />
                      <Text className="text-white text-sm font-semibold" numberOfLines={1}>Delete</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
            {existingQuizzes.length > visibleQuizCount && (
              <TouchableOpacity
                className="bg-white dark:bg-dark-surface border border-primary rounded-xl py-3 mb-4"
                onPress={() => setVisibleQuizCount((c) => c + EXISTING_PAGE_SIZE)}
              >
                <Text className="text-primary text-center font-medium">
                  Show more ({existingQuizzes.length - visibleQuizCount} remaining)
                </Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </ScrollView>

      {/* Questions View Modal */}
      <Modal
        visible={viewQuestionsModal}
        animationType="slide"
        transparent={true}
        onRequestClose={() => setViewQuestionsModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-center p-5">
          <View className="bg-white dark:bg-dark-surface rounded-xl p-5 max-h-[80%]">
            <View className="flex-row justify-between items-center mb-4">
              <Text className="text-lg font-bold text-gray-900 dark:text-gray-50">Quiz Questions</Text>
              <TouchableOpacity onPress={() => setViewQuestionsModal(false)}>
                <Text className="text-lg text-gray-500 dark:text-gray-400">✕</Text>
              </TouchableOpacity>
            </View>

            <FlatList
              data={currentQuizQuestions}
              keyExtractor={(_, i) => i.toString()}
              initialNumToRender={20}
              maxToRenderPerBatch={25}
              windowSize={5}
              renderItem={({ item: q, index: i }) => (
                <View className="mb-3 pb-3 border-b border-gray-100 dark:border-dark-border">
                  <Text className="font-medium mb-1 text-black dark:text-gray-50">
                    {i + 1}. {q.questionText}
                  </Text>
                  {q.correctAnswer ? (
                    <Text className="text-xs text-green-600 dark:text-green-400 font-medium">
                      Ans: {q.correctAnswer}
                    </Text>
                  ) : null}
                </View>
              )}
            />
          </View>
        </View>
      </Modal>

      {/* Edit Max Display Modal */}
      <Modal
        visible={editMaxDisplayModal}
        animationType="fade"
        transparent={true}
        onRequestClose={() => setEditMaxDisplayModal(false)}
      >
        <View className="flex-1 bg-black/50 justify-center items-center p-5">
          <View className="bg-white dark:bg-dark-surface rounded-xl p-5 w-full">
            <Text className="text-lg font-bold mb-4 text-center text-gray-900 dark:text-gray-50">
              Edit Max Display Questions
            </Text>

            <Text className="text-sm text-gray-600 dark:text-gray-300 mb-2">
              Maximum questions to display for this quiz:
            </Text>

            <TextInput
              placeholderTextColor="#6B7280"
              className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3 mb-4 text-gray-900 dark:text-gray-50"
              placeholder="Enter max display"
              value={newMaxDisplay}
              onChangeText={setNewMaxDisplay}
              keyboardType="numeric"
            />

            <View className="flex-row justify-between">
              <TouchableOpacity
                className="bg-gray-300 py-3 px-4 rounded-lg flex-1 mr-2"
                onPress={() => setEditMaxDisplayModal(false)}
              >
                <Text className="text-gray-800 dark:text-gray-100 text-center font-medium">
                  Cancel
                </Text>
              </TouchableOpacity>

              <TouchableOpacity
                className={`py-3 px-4 rounded-lg flex-1 ml-2 ${loading ? "bg-primary/5" : "bg-primary"
                  }`}
                onPress={handleUpdateMaxDisplay}
                disabled={loading}
              >
                {loading ? (
                  <ActivityIndicator size="small" color="#fff" />
                ) : (
                  <Text className="text-white text-center font-medium">
                    Save
                  </Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}
