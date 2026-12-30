FROM python:3.12-slim
WORKDIR /app
RUN pip install --no-cache-dir requests==2.32.5 websockets==15.0.1 kafka-python==2.2.15
COPY binance_crawler.py history.py pipeline.py ./
USER 10001
ENTRYPOINT ["python","-u","pipeline.py"]
CMD ["history"]
