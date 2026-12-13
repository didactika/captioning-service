import { Module } from "@nestjs/common";
import { FileManagerClient } from "./file-manager.client";
import { TranscriptionClient } from "./transcription.client";
import { TranslationClient } from "./translation.client";

/** The clients of the services the captioning works with. */
@Module({
    providers: [FileManagerClient, TranscriptionClient, TranslationClient],
    exports: [FileManagerClient, TranscriptionClient, TranslationClient],
})
export class ClientsModule {}
