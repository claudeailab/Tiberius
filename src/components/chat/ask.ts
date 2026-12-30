// A question another page has for the Chat: it is asked in a new one as soon as the Chat is open. Never through the address,
// where a link from anywhere could ask it
let question: string | null = null;
export const askInChat = (text: string) => { question = text; };
export const isAsked = () => question !== null;
export function takeQuestion() { const q = question; question = null; return q; }
