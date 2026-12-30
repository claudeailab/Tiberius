// Settings → AI Instructions. where: when it is used. along: what of the home and the person goes with it
export interface InstructionTopic { id: string; title: string; where: string; along: string; parts: { title?: string; text: string }[]; tools: { name: string; text: string; fields: string[] }[] }
