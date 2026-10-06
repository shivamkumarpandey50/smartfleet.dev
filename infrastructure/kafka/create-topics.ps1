$topics = 'order.created','payment.completed','order.confirmed','order.cancelled','order.ready','delivery.created','delivery.accepted','delivery.picked_up','delivery.delivered'
$bin = '/opt/kafka/bin/kafka-topics.sh'
foreach ($t in $topics) {
  docker exec smartfleet-kafka $bin --bootstrap-server localhost:9092 --create --if-not-exists --topic $t --partitions 3 --replication-factor 1 | Out-Null
  docker exec smartfleet-kafka $bin --bootstrap-server localhost:9092 --create --if-not-exists --topic "$t.dlq" --partitions 1 --replication-factor 1 | Out-Null
}
docker exec smartfleet-kafka $bin --bootstrap-server localhost:9092 --list