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
import * as XLSX from "xlsx";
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

  // Existing tab: render quizzes in pages — drawing all ~190 cards at once made
  // opening the tab and switching light/dark mode take several seconds.
  const EXISTING_PAGE_SIZE = 15;
  const [visibleQuizCount, setVisibleQuizCount] = useState(EXISTING_PAGE_SIZE);

  const instructionsText = `Upload an Excel file with these columns:
• Question Text
• Correct Answer
• Explanation (optional)
• Time Limit (optional)`;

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
        // quizLevels is stored as { "1": true, "2": true, ... }. Firebase returns
        // sequential numeric keys as an ARRAY ([empty, true, true, ...]), so the
        // level numbers are the KEYS/indices, never the values.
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

  // After any admin change to a level: make sure the level is listed in
  // /quizLevels (so users can see it) and clear the server caches so users
  // get the new questions immediately instead of a 7-day-old copy.
  // registerLevel = true only right after a quiz was ADDED (no extra read needed).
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
    fetchExistingQuizzes().finally(() => setRefreshing(false));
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

      Alert.alert(
        "Success",
        `Generated ${countNum} questions for level ${levelNum}!`
      );

      setAutoGenLevel("");
      setAutoGenCount("");
      fetchExistingQuizzes();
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

  // Generates one question. Operations are picked from a rotating, shuffled
  // list (so a set is evenly spread across + - × ÷), and operand sizes vary
  // between small / medium / large instead of always "big + big".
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

      const workbook = XLSX.read(fileContent, {
        type: "base64",
        cellDates: true,
        cellNF: false,
        cellText: false,
      });

      if (workbook.SheetNames.length === 0) {
        throw new Error("No sheets found in the Excel file");
      }

      const sheetName = workbook.SheetNames[0];
      const worksheet = workbook.Sheets[sheetName];

      const jsonData = XLSX.utils.sheet_to_json(worksheet, {
        header: 1,
        defval: "",
      });

      if (jsonData.length < 2) {
        throw new Error(
          "Excel file must contain at least a header row and one data row"
        );
      }

      const headers = jsonData[0] as string[];
      const expectedHeaders = [
        "question text",
        "correct answer",
        "explanation",
        "time limit",
      ];

      const headerMap: { [key: string]: number } = {};
      expectedHeaders.forEach((expectedHeader) => {
        const matchingIndex = headers.findIndex(
          (header) =>
            header.toLowerCase().trim() === expectedHeader.toLowerCase()
        );
        if (matchingIndex !== -1) {
          headerMap[expectedHeader] = matchingIndex;
        }
      });

      const requiredHeaders = ["question text", "correct answer"];
      const missingHeaders = requiredHeaders.filter(
        (header) => !(header in headerMap)
      );

      if (missingHeaders.length > 0) {
        throw new Error(
          `Missing required columns: ${missingHeaders.join(", ")}\n\n` +
          `Expected columns: ${expectedHeaders.join(", ")}\n` +
          `Found columns: ${headers.join(", ")}`
        );
      }

      const dataRows = jsonData.slice(1) as any[][];
      const newQuestions: Question[] = [];

      dataRows.forEach((row, index) => {
        try {
          if (
            !row ||
            row.every((cell) => !cell || cell.toString().trim() === "")
          ) {
            return;
          }

          const questionText =
            row[headerMap["question text"]]?.toString().trim() || "";
          const correctAnswer =
            row[headerMap["correct answer"]]?.toString().trim() || "";

          if (!questionText || !correctAnswer) {
            return;
          }

          const explanation =
            row[headerMap["explanation"]]?.toString().trim() || "";
          const timeLimit = parseInt(
            row[headerMap["time limit"]]?.toString() || "30"
          );

          const question: Question = {
            questionText,
            points: 0,
            correctAnswer,
            answerType: "manual",
            explanation,
            timeLimit: isNaN(timeLimit) ? 30 : Math.max(1, timeLimit),
          };

          newQuestions.push(question);
        } catch (rowError) {
          // console.error(`Error processing row ${index + 2}:`, rowError);
        }
      });

      if (newQuestions.length === 0) {
        throw new Error(
          "No valid questions found in the Excel file. Please check your data format."
        );
      }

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

  const handleAddQuiz = async () => {
    if (!currentUser || !isAdmin) {
      Alert.alert("Error", "Admin authentication required");
      return;
    }

    if (!areQuizFieldsValid() || !areQuestionsValid()) return;

    setLoading(true);
    try {
      const levelNum = Number(level);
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

      Alert.alert(
        "Success",
        `Quiz created successfully!\nLevel: ${levelNum}\nQuestions: ${questions.length}`
      );
      resetForm();
      fetchExistingQuizzes();
    } catch (error: any) {
      // console.error("Error saving quiz:", error);
      Alert.alert("Error", `Failed to save quiz: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const areQuizFieldsValid = () => {
    if (!level) {
      Alert.alert("Validation Error", "Level is required");
      return false;
    }
    const levelNum = Number(level);
    if (isNaN(levelNum)) {
      Alert.alert("Validation Error", "Level must be a number");
      return false;
    }
    return true;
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
      const quizRef = ref(database, `quizzes/${currentQuizId}`);
      await update(quizRef, {
        maxDisplayQuestions: displayNum,
        updatedAt: serverTimestamp(),
      });
      await syncLevelAfterChange(Number(currentQuizId.split("/")[0]));

      Alert.alert("Success", `Max display questions updated to ${displayNum}`);
      fetchExistingQuizzes();
      setEditMaxDisplayModal(false);
    } catch (error) {
      // console.error("Error updating max display:", error);
      Alert.alert("Error", `Failed to update: ${error.message}`);
    } finally {
      setLoading(false);
    }
  };

  const openEditMaxDisplay = (quizId: string, currentValue: number) => {
    setCurrentQuizId(quizId);
    setNewMaxDisplay(currentValue.toString());
    setEditMaxDisplayModal(true);
  };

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
                  <Text className="text-sm text-gray-600 dark:text-gray-300 mb-1">Level</Text>
                  <TextInput
                    placeholderTextColor="#6B7280"
                    className="bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-dark-border rounded-lg p-3 text-gray-800 dark:text-gray-100"
                    placeholder="Enter level"
                    value={level}
                    onChangeText={setLevel}
                    keyboardType="numeric"
                  />
                  <Text className="text-gray-500 dark:text-gray-400 text-xs mt-1">
                    Points per question = level value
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
                      {level || "0"}
                    </Text>
                  </View>
                  <View className="flex-row justify-between">
                    <Text className="text-primary">Total Points:</Text>
                    <Text className="text-primary font-medium">
                      {questions.length * (level ? parseInt(level) : 0)}
                    </Text>
                  </View>
                </View>
              </View>
            </View>

            {/* Questions Section */}
            <View className="mb-4">
              <View className="flex-row justify-between items-center mb-3">
                <Text className="text-base font-medium text-gray-800 dark:text-gray-100">
                  Questions ({questions.length})
                </Text>
                <TouchableOpacity
                  className="bg-primary py-2 px-3 rounded-lg"
                  onPress={addNewQuestion}
                >
                  <Text className="text-white font-medium">+ Add Question</Text>
                </TouchableOpacity>
              </View>

              {questions.map((question, index) =>
                renderQuestionCard(question, index)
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

            {/* Import Section */}
            <View className="bg-primary/5 rounded-xl p-4 mb-4">
              <Text className="text-xs text-gray-600 dark:text-gray-300 mb-2">
                {instructionsText}
              </Text>
              <TouchableOpacity
                className="bg-primary py-3 rounded-lg items-center"
                onPress={pickFile}
              >
                <Text className="text-white font-medium">
                  Import Questions from Excel
                </Text>
              </TouchableOpacity>
            </View>

            {/* Submit Button */}
            <TouchableOpacity
              className={`py-3 rounded-lg items-center ${loading ? "bg-gray-400" : "bg-green-500"
                }`}
              onPress={handleAddQuiz}
              disabled={loading}
            >
              {loading ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text className="text-white font-medium text-base">
                  Submit Quiz
                </Text>
              )}
            </TouchableOpacity>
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
