export const MATH_QUOTES = [
  // "Math is the music of reason.",
  // "Pure mathematics is, in its way, the poetry of logical ideas.",
  // "The only way to learn mathematics is to do mathematics.",
  // "Without mathematics, there's nothing you can do. Everything around you is mathematics.",
  // "Mathematics is not about numbers, equations, computations, or algorithms: it is about understanding.",
  // "Go down deep enough into anything and you will find mathematics.",
  // "The essence of mathematics is not to make simple thinghomes complicated, but to make complicated things simple.",
  // "Mathematics knows no races or geographic boundaries; for mathematics, the cultural world is one country.",
  // "Mathematics is the language with which God has written the universe.",
  // "In mathematics you don't understand things. You just get used to them.",
  // "Mathematics is the art of giving the same name to different things.",
  // "The mathematician's patterns, like the painter's or the poet's, must be beautiful.",
  // "Mathematics is the most beautiful and most powerful creation of the human spirit.",
  // "As far as the laws of mathematics refer to reality, they are not certain; and as far as they are certain, they do not refer to reality.",
  // "Do not worry about your difficulties in mathematics. I can assure you mine are still greater.",
  // "Mathematics is the queen of sciences and arithmetic is the queen of mathematics.",

  "Competitive exams me sabko same questions milte hain... par selection uska hota hai jiski calculation speed fast hoti hai.",
  "Sirf sahi answer lana enough nahi hota…time se pehle lana hi asli game hota hai.",
  "Jitna fast tum calculate karoge…utne zyada questions attempt kar paoge.",
  "Accuracy zaroori hai, lekin akeli kaafi nahi…speed ke bina rank lana mushkil ho jata hai.",
  "Exam hall me har second matter karta hai…slow calculation seedha tumhare marks kam karta hai.",
  "Topper aur baaki logon me ek hi difference hota hai…unki calculation speed bahut fast hoti hai.",
  "Time kam hota hai aur pressure high…aise me fast calculation hi tumhara sabse bada weapon hai.",
  "Overthinking me time waste mat karo…smart aur fast calculation se game jeeto.",
  "Selection luck se nahi hota…fast calculation aur practice se hota hai.",
  "Jitni tez tumhari calculation hogi…utne jyada tumhare selection chances honge.",
];

export const getRandomQuote = () => {
  return MATH_QUOTES[Math.floor(Math.random() * MATH_QUOTES.length)];
};
