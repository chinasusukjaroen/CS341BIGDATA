# Analytics Data Contract

Backend อ่าน JSON ตาม schema `1.0` ใน [analysis_batch](../pm25_weather/aws/lambdas/analysis_batch/app.py) ค่าเริ่มต้นของ publisher คือ `analytics/` และตั้งค่า Prefix ของเว็บด้วย `S3_ANALYSIS_PREFIX` ตรวจไฟล์จริงใน S3 ด้วย `ListObjectsV2` และ `GetObject` แบบ read-only แล้ว

ทุกไฟล์ผลลัพธ์มี `metadata` ซึ่งประกอบด้วย `schema_version`, `generated_at` แบบ ISO 8601 UTC, `source`, `available_years` และ `missing_value_policy: "exclude_null"` ส่วน `_SUCCESS.json` เขียนเป็นไฟล์สุดท้าย มี `status`, `schema_version`, `generated_at`, `available_years`, `source_table`, `total_records` และ `json_keys` แบบ full S3 keys

## การแมปไฟล์

| Object key ภายใต้ Prefix | Payload และ grain | API และหน้าเว็บ |
|---|---|---|
| `_SUCCESS.json` | รายชื่อ outputs และปีที่มี curated success marker | `metadata.years` แสดงปีใน manifest, `dataYears` แสดงปีที่มี PM2.5, `stationYears` แสดงปีที่มีสถานี และ `metadata.generatedAt` ใช้กำกับทุก request |
| `overall/kpi.json` | `period.start_date/end_date` เป็น `YYYY-MM-DD`, `metrics`, `valid_records` | `summary` ส่ง `period`, `metrics` และ `validRecords` เป็น camelCase |
| `overall/yearly_trend.json` | แถวรายเดือน `year`, `month`, `label`, `avg_pm25`, `sample_size` | `yearly.items` ส่ง `year`, `month`, `pm25`, `sampleSize` ตามลำดับเวลา |
| `yearly/year=YYYY/monthly_trend.json` | `year`, `unit` และแถว `month`, `label`, `avg_pm25`, `sample_size` | `monthly` รับปีจาก manifest กราฟแสดงตำแหน่ง Jan–Dec และเว้นช่องสำหรับค่า null |
| `yearly/year=YYYY/station_summary.json` | `year`, `unit` และแถว `station_id`, `avg_pm25`, `max_pm25`, `sample_size` | `stations.items` ใช้ `stationId`, `pm25`, `maxPm25`, `sampleSize` และเรียงตามค่าเฉลี่ย ส่วน `metadata.stations` รวม ID ทุกปีที่อ่านได้ โดย `stationsComplete` ระบุว่าอ่านครบหรือไม่ |
| `overall/weather_trend.json` | ค่าเฉลี่ยรายเดือน `avg_pm25`, `avg_<variable>` และ `sample_size` แยกตัวแปร | `weather.items` แมปค่าเฉลี่ยเป็น `pm25` และ ID ของตัวแปร |
| `overall/correlation.json` | `method: "pearson"`, `granularity: "station_daily"` และแถว `variable`, `label`, `unit`, `correlation`, `sample_size` | `correlation` แสดง `correlation`, `sampleSize` และคำอธิบายเมื่อค่าเป็น null |
| `overall/scatter_data.json` | `variables`, `total_eligible_records`, `returned_records`, `is_sampled` และแถว `station_id`, `date`, `pm25`, ฟิลด์สภาพอากาศ | `scatter.items` ใช้ `stationId`, `date`, `pm25`, `value` สำหรับตัวแปรที่เลือก |
| `overall/weather_condition.json`, `overall/wind_direction.json` | Publisher สรุปฝน/ไม่มีฝน และทิศทางลมแยกเป็น 8 ทิศ | ผลลัพธ์แยกสำหรับงานในอนาคต |

ปี เดือน จำนวนแถว และจำนวนคู่เป็นจำนวนเต็ม `station_id` เป็น string เพื่อรักษาศูนย์นำหน้า ค่าที่วัดและค่าเฉลี่ยเป็นตัวเลขหรือ null วันที่ของจุด scatter เป็น `YYYY-MM-DD` และมีคีย์เฉพาะ `station_id + date` Backend ตรวจรูปแบบ ช่วงค่าที่จำเป็น และคีย์ซ้ำก่อนแสดงผล PM2.5 ใช้ `µg/m³` ซึ่งเป็นหน่วยเดียวกับ `ug/m3` ในไฟล์

## ผลตรวจ S3

พบ JSON 14 ไฟล์ใน `analytics/` รอบเผยแพร่ `2026-11-12T03:36:46.481141+00:00` ส่วน `analysis/` ว่าง Manifest ระบุปี 2024–2026 แต่ช่วงวันที่ของ KPI คือ 1 มกราคม–31 ธันวาคม 2024 กราฟรายเดือนและกราฟสถานีจึงเริ่มที่ 2024 และระบุปี 2025–2026 ว่าไม่มีข้อมูล

KPI นับ 7,486 records จาก 21 สถานี ค่าอุณหภูมิและความชื้นใช้ 6,444 records ต่อค่าคำนวณ ไฟล์ scatter มี 6,444 คู่สำหรับแต่ละตัวแปรจาก 18 สถานี และ publisher ส่งมาครบในรอบนี้ API ส่งจุดแสดงผล 1,000 จุดต่อกราฟและคงสถิติจากทุกคู่ แหล่งข้อมูลเรียงเดือนเป็น `1, 10, 11, 12, 2, …` ในไฟล์รวม Backend เรียงใหม่ตามตัวเลขปีกับเดือนก่อนส่ง

| Object key ภายใต้ `analytics/` | ขนาด (ไบต์) | เนื้อหาที่ตรวจ |
|---|---:|---|
| `_SUCCESS.json` | 772 | Manifest |
| `overall/kpi.json` | 499 | KPI และช่วงข้อมูล |
| `overall/yearly_trend.json` | 1,334 | 12 เดือน |
| `overall/weather_trend.json` | 5,732 | 12 เดือน |
| `overall/correlation.json` | 892 | Pearson 5 ตัวแปร |
| `overall/scatter_data.json` | 1,218,960 | 6,444 station-day จาก 18 สถานี |
| `overall/weather_condition.json` | 445 | 2 สภาพฝน |
| `overall/wind_direction.json` | 789 | 8 ทิศ |
| `yearly/year=2024/monthly_trend.json` | 1,118 | 12 เดือนมีค่า |
| `yearly/year=2024/station_summary.json` | 2,014 | 21 สถานี |
| `yearly/year=2025/monthly_trend.json` | 940 | 12 เดือนมีค่า null |
| `yearly/year=2025/station_summary.json` | 242 | 0 สถานี |
| `yearly/year=2026/monthly_trend.json` | 940 | 12 เดือนมีค่า null |
| `yearly/year=2026/station_summary.json` | 242 | 0 สถานี |

## นิยามและข้อจำกัด

- KPI ใช้ Athena `AVG(pm25)`, `MAX(pm25)`, `AVG(temperature_2m_mean)`, `COUNT(DISTINCT station_id)`, `AVG(relative_humidity_2m_mean)` และ `COUNT(*)` โดยนับจาก curated records ของปีที่เผยแพร่ ค่าเฉลี่ยรายเดือนและรายสถานีมาจาก aggregate ที่ publisher คำนวณจาก observation โดยตรง
- ตัวแปรสภาพอากาศคือ `temperature_2m_mean` (°C), `relative_humidity_2m_mean` (%), `precipitation_sum` (mm/day), `precipitation_hours` (hours/day) และ `wind_speed_10m_max` (km/h) ข้อมูลรายเดือนได้จากค่าเฉลี่ยของ daily summaries กราฟใช้ Min–Max แยกตัวแปรในช่วงข้อมูลเดียวกันและใช้ 0.5 เมื่อค่า valid คงที่ Tooltip แสดงค่าต้นฉบับ ช่องว่างคือเดือนที่ไม่มี observation
- Pearson มาจากคู่ที่มี PM2.5 และค่าตัวแปรใน station-day เดียวกันจากทุกปีที่เผยแพร่ ค่า undefined คงเป็น null ทิศทางลมเป็นข้อมูลเชิงวงกลมและ weather code เป็นหมวดหมู่ จึงแยกจากกราฟตัวแปรเชิงปริมาณ
- `total_eligible_records` ของ scatter นับแถวที่มีตัวแปรสภาพอากาศอย่างน้อยหนึ่งตัว จึงใช้เป็นจำนวนคู่ของตัวแปรเดียวไม่ได้ API แสดงจำนวนคู่ในไฟล์และจำนวนที่แสดงจริง โดยเลือกไม่เกิน 1,000 จุดจากลำดับที่ publisher สร้างอย่างคงตัว จำนวนคู่ทั้งหมดและ Pearson ใช้ผลที่เผยแพร่ในรอบเดียวกันเมื่อจำนวนคู่สอดคล้องกัน เส้น OLS ใช้คู่ทั้งหมดของตัวแปรเมื่อ publisher ส่งข้อมูลครบ มีอย่างน้อย 3 คู่ และแกน X มีความแปรปรวน
- ไฟล์ Analytics ไม่มีชื่อสถานี หน้าเว็บจึงใช้ station ID การเพิ่มชื่อสถานีต้องมีชื่อใน station summary หรือ station dimension ที่มี ID ตรงกัน หากต้องการ trend line เมื่อ publisher ส่งเพียงตัวอย่าง ให้ publisher ส่งสัมประสิทธิ์จาก valid pairs ทั้งหมดเพิ่มเติม

## การอ่านและ cache

API ส่ง `{ status: "success", data, metadata: { generatedAt } }` โดยเวลามาจาก manifest ค่าเป็น null เมื่อไม่มี timestamp Backend ใช้คีย์ที่กำหนดในโค้ดและตรวจว่ามีใน manifest เท่านั้น รวม request ที่กำลังอ่าน JSON ชุดเดียวกัน และ cache ผลที่แปลงสำเร็จตาม TTL ค่า 0 ปิดการเก็บผลข้าม request อ่าน JSON ได้สูงสุด 32 MiB ต่อไฟล์

`GET /api/analytics/metadata?refresh=1` บังคับตรวจ manifest ได้สูงสุดหนึ่งครั้งต่อ 5 วินาทีต่อ Express process เมื่อ timestamp เปลี่ยน ผลอ่านไฟล์จะใช้ cache ของรอบใหม่ ถ้า publisher เขียนไฟล์รอบใหม่ทับคีย์เดิมก่อน manifest เสร็จ Backend ตอบ `409` เมื่อพบ timestamp คนละรอบ ให้ลองใหม่หลังการเผยแพร่เสร็จ
