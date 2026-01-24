import { v4 as uuidv4, validate as uuidValidate } from "uuid";

export const generateChatId = () => uuidv4();
export const isValidChatId = (value: string) => uuidValidate(value);
