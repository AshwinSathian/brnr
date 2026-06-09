import {
  BRNR_MEDIA_ROUTES,
  type BrnrMediaUploadResponseDto,
} from "@brnr/contracts";
import { apiRequest } from "./client";

function mediaPath(...parts: string[]): string {
  return [BRNR_MEDIA_ROUTES.root, ...parts].join("/");
}

export async function uploadMedia(
  blob: string,
  ttlSec: number,
): Promise<BrnrMediaUploadResponseDto> {
  return apiRequest<BrnrMediaUploadResponseDto>({
    method: "POST",
    path: mediaPath(),
    auth: true,
    body: { blob, ttlSec },
  });
}

export async function fetchMediaBlob(mediaId: string): Promise<string> {
  return apiRequest<string>({
    method: "GET",
    path: mediaPath(mediaId),
    auth: true,
  });
}
