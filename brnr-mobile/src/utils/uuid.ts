import { isValidChatId as isValidShortChatId } from "@brnr/contracts";
import { generateChatId as generateShortChatId } from "./chatId";

export const generateChatId = () => generateShortChatId();
export const isValidChatId = (value: string) => isValidShortChatId(value);
