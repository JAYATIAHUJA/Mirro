FROM python:3.12-slim
WORKDIR /voice
RUN pip install --no-cache-dir faster-whisper==1.2.1
COPY server.py .
CMD ["python", "server.py"]
