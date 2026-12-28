FROM apache/spark:4.3.0-python3
USER root
RUN pip3 install --no-cache-dir pymongo==4.13.2 numpy==1.26.4
WORKDIR /app
ENV PYTHONPATH=/app:/opt/spark/python/lib/pyspark.zip:/opt/spark/python/lib/py4j-0.10.9.9-src.zip \
    PYTHONUNBUFFERED=1 SPARK_LOCAL_IP=127.0.0.1
COPY . /app/speed_layer
# Tải connector Kafka từ Maven lúc build, chỉ chép các jar Spark chưa có để lúc chạy không cần mạng.
RUN python3 -c "from speed_layer.__main__ import create_spark; create_spark('warm').stop()" \
    && cp /root/.ivy2*/jars/*kafka*.jar /root/.ivy2*/jars/*commons-pool2*.jar /opt/spark/jars/ && rm -rf /root/.ivy2* \
    && mkdir -p /checkpoints /models && chown 185:185 /checkpoints /models
# Rỗng thì create_spark không tải lại package, dùng jar đã có trong /opt/spark/jars.
ENV SPARK_KAFKA_PACKAGE=""
USER 185
ENTRYPOINT ["python3", "-m", "speed_layer"]
