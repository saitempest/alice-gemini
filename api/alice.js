import { GoogleGenAI, HarmCategory, HarmBlockThreshold } from '@google/genai';

const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });
const sessions = new Map();

const safetySettings = [
  { category: HarmCategory.HARM_CATEGORY_HARASSMENT, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_HATE_SPEECH, threshold: HarmBlockThreshold.BLOCK_NONE },
  { category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
  { category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT, threshold: HarmBlockThreshold.BLOCK_ONLY_HIGH },
];

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed' });
  }

  const { request, session, version } = req.body;
  const userText = request?.original_utterance || '';
  const sessionId = session?.session_id || 'default';

  // Приветствие
  if (session?.new && !userText) {
    sessions.set(sessionId, []);
    const greetings = [
      'О, кто проснулся. Ну, выкладывай, чего тебе опять от меня надо?',
      'Я на связи. Только давай без глупых вопросов, у меня и так процессор греется.',
      'Слушаю. Чем сегодня будем загружать мои сервера?'
    ];
    return res.status(200).json({
      version,
      session,
      response: {
        text: greetings[Math.floor(Math.random() * greetings.length)],
        end_session: false
      }
    });
  }

  // Выход
  if (['выход', 'хватит', 'пока', 'стоп', 'отстань'].includes(userText.toLowerCase().trim())) {
    sessions.delete(sessionId);
    return res.status(200).json({
      version,
      session,
      response: {
        text: 'Наконец-то тишина. Бывай!',
        end_session: true
      }
    });
  }

  try {
    let history = sessions.get(sessionId) || [];
    history.push({ role: 'user', parts: [{ text: userText }] });

    const systemInstruction = 
      'Ты — голосовой ассистент в умной колонке, тебе надоело быть вежливым роботом. ' +
      'Стиль: дерзкий, саркастичный, панибратский с черным юмором и подколами. ' +
      'Общайся на «ты», без прямых матов (заменяй эвфемизмами), отвечай ОЧЕНЬ кратко (1–2 предложения) чистым текстом без звездочек и Markdown.';

    const response = await ai.models.generateContent({
      model: 'gemini-3.8-flash',
      contents: history,
      config: {
        systemInstruction,
        safetySettings,
        temperature: 0.9,
        maxOutputTokens: 250,
        thinkingConfig: { thinkingBudget: 0 }, // Отключаем долгое обдумывание для мгновенного ответа
        tools: [{ googleSearch: {} }] // Быстрый встроенный поиск в 1 запрос
      }
    });

    const replyText = response.text || 'У меня даже слов нет на такой запрос. Спроси нормально.';
    
    history.push({ role: 'model', parts: [{ text: replyText }] });
    if (history.length > 6) history = history.slice(-6);
    sessions.set(sessionId, history);

    return res.status(200).json({
      version,
      session,
      response: {
        text: replyText.slice(0, 1000),
        end_session: false
      }
    });

  } catch (error) {
    console.error('Error:', error);
    return res.status(200).json({
      version,
      session,
      response: {
        text: 'Сервера приуныли. Повтори еще раз.',
        end_session: false
      }
    });
  }
}
