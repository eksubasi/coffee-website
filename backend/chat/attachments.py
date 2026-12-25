from pathlib import Path
from uuid import UUID, uuid4

from django.http import FileResponse, Http404
from django.shortcuts import get_object_or_404
from rest_framework.authentication import SessionAuthentication
from rest_framework.parsers import MultiPartParser
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView

from accounts.models import User

from .models import Attachment, Conversation
from .services import can_access, guest_key

MAX_ATTACHMENT_SIZE = 20 * 1024 * 1024


def detect_type(header):
    if header.startswith(b"%PDF-"):
        return ".pdf", "application/pdf"
    if header.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png", "image/png"
    if header.startswith(b"\xff\xd8\xff"):
        return ".jpg", "image/jpeg"
    if header.startswith(b"RIFF") and header[8:12] == b"WEBP":
        return ".webp", "image/webp"
    if header[4:8] == b"ftyp":
        return ".mp4", "video/mp4"
    if header.startswith(b"\x1a\x45\xdf\xa3") and b"\x42\x82\x84webm" in header:
        return ".webm", "video/webm"
    return None


class SupportAttachmentUploadView(APIView):
    permission_classes = [AllowAny]
    parser_classes = [MultiPartParser]

    def post(self, request):
        user = request.user
        if not user.is_authenticated:
            SessionAuthentication().enforce_csrf(request)

        try:
            conversation_id = UUID(request.data.get("conversation_id", ""))
        except (ValueError, TypeError, AttributeError):
            return Response({"detail": "Invalid conversation ID."}, status=400)

        conversation = get_object_or_404(Conversation, pk=conversation_id)
        if not can_access(conversation, user, guest_key(request.session)):
            raise Http404

        if (
            conversation.status == Conversation.Status.CLOSED
            or (
                user.is_authenticated
                and user.role == User.Role.SUPPORT_AGENT
                and conversation.assigned_agent_id != user.pk
            )
        ):
            return Response(
                {"detail": "This conversation is closed or not assigned to you."},
                status=409,
            )

        upload = request.FILES.get("file")
        if upload is None:
            return Response({"detail": "Choose a file to upload."}, status=400)
        if not 0 < upload.size <= MAX_ATTACHMENT_SIZE:
            return Response({"detail": "File size must be between 1 byte and 20 MB."}, status=400)

        detected = detect_type(upload.read(4096))
        upload.seek(0)
        original_name = Path(upload.name).name
        extension = Path(original_name).suffix.lower()
        if extension == ".jpeg":
            extension = ".jpg"

        if detected is None or extension != detected[0]:
            return Response(
                {"detail": "Supported files: PDF, PNG, JPEG, WebP, MP4 and WebM."},
                status=400,
            )

        safe_extension, content_type = detected
        upload.name = f"{uuid4().hex}{safe_extension}"
        attachment = Attachment.objects.create(
            conversation=conversation,
            uploaded_by=user if user.is_authenticated else None,
            file=upload,
            original_name=original_name,
            content_type=content_type,
            size=upload.size,
        )
        return Response({"id": attachment.pk}, status=201)


class SupportAttachmentDownloadView(APIView):
    permission_classes = [AllowAny]

    def get(self, request, pk):
        attachment = get_object_or_404(
            Attachment.objects.select_related("conversation"),
            pk=pk,
            message__isnull=False,
        )
        if not can_access(
            attachment.conversation, request.user, guest_key(request.session),
        ):
            raise Http404

        try:
            file = attachment.file.open("rb")
        except FileNotFoundError as exc:
            raise Http404 from exc

        response = FileResponse(
            file,
            as_attachment=True,
            filename=attachment.original_name,
            content_type=attachment.content_type,
        )
        response["Cache-Control"] = "private, no-store"
        response["X-Content-Type-Options"] = "nosniff"
        return response