// Configuration → AI Instructions: a topic is a tab, its sections are tabs inside it. where: when it is used. along: what of the home
// and the person goes with it. A section's text that starts with its own title ("Cards:") is shown without that line
export interface Told { title?: string; text: string }
export interface ToldTool { name: string; text: string; fields: string[] }
export interface InstructionSection { title: string; along?: string; parts: Told[] }
export interface InstructionTopic { id: string; title: string; where: string; sections: InstructionSection[]; tools: { title?: string; tools: ToldTool[] }[] }
