const express = require('express');
const { createClient } = require('@supabase/supabase-js');
const cors = require('cors');
require('dotenv').config();

const app = express();
const port = process.env.PORT || 3001;

app.use(cors());
app.use(express.json({ limit: '10mb' }));

console.log('SUPABASE_URL:', process.env.SUPABASE_URL ? '已设置' : '未设置');
console.log('SUPABASE_KEY:', process.env.SUPABASE_KEY ? '已设置' : '未设置');

let supabase;
try {
  supabase = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_KEY);
  console.log('Supabase 客户端初始化成功');
} catch (err) {
  console.error('Supabase 初始化失败:', err.message);
  supabase = null;
}

const handleError = (res, error, defaultMsg = '服务器错误') => {
  console.error(error);
  res.status(500).json({ error: defaultMsg, details: error.message });
};

const requireDb = (req, res, next) => {
  if (!supabase) {
    return res.status(503).json({ error: '数据库未连接，请检查环境变量' });
  }
  next();
};

// 根路由测试
app.get('/', (req, res) => {
  res.json({ message: 'Fit Helper Backend 运行中', supabase_ready: !!supabase });
});

// ========== 体重记录 ==========
app.get('/api/weight_records', requireDb, async (req, res) => {
  const { data, error } = await supabase
    .from('weight_records')
    .select('*')
    .order('recorded_date', { ascending: true });
  if (error) return handleError(res, error);
  res.json(data);
});

app.post('/api/weight_records', requireDb, async (req, res) => {
  const { weight, recorded_date } = req.body;
  const { data, error } = await supabase
    .from('weight_records')
    .insert([{ weight, recorded_date }])
    .select();
  if (error) {
    if (error.code === '23505') return res.status(400).json({ error: '该日期已有记录' });
    return handleError(res, error);
  }
  res.json(data[0]);
});

app.delete('/api/weight_records/:id', requireDb, async (req, res) => {
  const { id } = req.params;
  const { error } = await supabase.from('weight_records').delete().eq('id', id);
  if (error) return handleError(res, error);
  res.json({ deleted: id });
});

// ========== 饮食记录 ==========
app.get('/api/food_records', requireDb, async (req, res) => {
  const date = req.query.date || new Date().toISOString().slice(0, 10);
  const { data, error } = await supabase
    .from('food_records')
    .select('*')
    .eq('recorded_date', date)
    .order('id', { ascending: false });
  if (error) return handleError(res, error);
  res.json(data);
});

app.post('/api/food_records', requireDb, async (req, res) => {
  const { food_name, calories, meal_type, recorded_date } = req.body;
  if (!food_name || !calories || !recorded_date) {
    return res.status(400).json({ error: '缺少必要字段' });
  }
  const { data, error } = await supabase
    .from('food_records')
    .insert([{ food_name, calories, meal_type, recorded_date }])
    .select();
  if (error) return handleError(res, error);
  res.json(data[0]);
});

app.delete('/api/food_records/:id', requireDb, async (req, res) => {
  const { id } = req.params;
  const { error } = await supabase.from('food_records').delete().eq('id', id);
  if (error) return handleError(res, error);
  res.json({ deleted: id });
});

app.get('/api/daily_calories', requireDb, async (req, res) => {
  const { start, end } = req.query;
  if (!start || !end) return res.status(400).json({ error: '缺少 start 或 end 参数' });
  const { data, error } = await supabase
    .from('food_records')
    .select('recorded_date, calories')
    .gte('recorded_date', start)
    .lte('recorded_date', end);
  if (error) return handleError(res, error);
  const map = new Map();
  for (const row of data) {
    const total = (map.get(row.recorded_date) || 0) + row.calories;
    map.set(row.recorded_date, total);
  }
  const result = Array.from(map.entries()).map(([recorded_date, total]) => ({ recorded_date, total }));
  result.sort((a, b) => a.recorded_date.localeCompare(b.recorded_date));
  res.json(result);
});

// ========== 训练计划 ==========
app.get('/api/training/plan', requireDb, async (req, res) => {
  const { data: plan, error: planErr } = await supabase
    .from('training_plans')
    .select('*')
    .limit(1)
    .maybeSingle();
  if (planErr) return handleError(res, planErr);
  if (!plan) return res.json(null);
  const { data: schedules, error: schErr } = await supabase
    .from('plan_schedules')
    .select('*')
    .eq('plan_id', plan.id)
    .order('weekday');
  if (schErr) return handleError(res, schErr);
  res.json({ ...plan, schedules });
});

app.post('/api/training/plan', requireDb, async (req, res) => {
  const { name, days_per_week, schedules } = req.body;
  try {
    await supabase.from('plan_schedules').delete().neq('id', 0);
    await supabase.from('training_plans').delete().neq('id', 0);
    const { data: planData, error: planErr } = await supabase
      .from('training_plans')
      .insert([{ name, days_per_week }])
      .select();
    if (planErr) throw planErr;
    const planId = planData[0].id;
    if (schedules && schedules.length) {
      const schedulesToInsert = schedules.map(s => ({ plan_id: planId, weekday: s.weekday, routine_name: s.routine_name }));
      const { error: schErr } = await supabase.from('plan_schedules').insert(schedulesToInsert);
      if (schErr) throw schErr;
    }
    res.json({ id: planId });
  } catch (err) {
    handleError(res, err);
  }
});

// ========== 训练记录 ==========
app.get('/api/workout/logs', requireDb, async (req, res) => {
  const { data, error } = await supabase
    .from('workout_logs')
    .select('*')
    .order('log_date', { ascending: false });
  if (error) return handleError(res, error);
  for (const log of data) {
    const { data: exData } = await supabase
      .from('workout_exercises')
      .select('*')
      .eq('log_id', log.id);
    log.exercises = exData || [];
  }
  res.json(data);
});

app.get('/api/workout/logs/month', requireDb, async (req, res) => {
  const { year, month } = req.query;
  const startDate = `${year}-${String(month).padStart(2, '0')}-01`;
  const lastDay = new Date(parseInt(year), parseInt(month), 0).getDate();
  const endDate = `${year}-${String(month).padStart(2, '0')}-${lastDay}`;
  const { data, error } = await supabase
    .from('workout_logs')
    .select('log_date, routine_name, duration_min, id')
    .gte('log_date', startDate)
    .lte('log_date', endDate)
    .order('log_date', { ascending: true });
  if (error) return handleError(res, error);
  res.json(data);
});

app.post('/api/workout/logs', requireDb, async (req, res) => {
  const { log_date, routine_name, duration_min, notes, exercises } = req.body;
  if (!log_date) return res.status(400).json({ error: '日期必填' });
  const { data: logData, error: logErr } = await supabase
    .from('workout_logs')
    .insert([{ log_date, routine_name, duration_min, notes }])
    .select();
  if (logErr) return handleError(res, logErr);
  const logId = logData[0].id;
  if (exercises && exercises.length) {
    const exToInsert = exercises.map(ex => ({ log_id: logId, ...ex }));
    const { error: exErr } = await supabase.from('workout_exercises').insert(exToInsert);
    if (exErr) console.error(exErr);
  }
  res.json({ id: logId });
});

app.delete('/api/workout/logs/:id', requireDb, async (req, res) => {
  const { id } = req.params;
  await supabase.from('workout_exercises').delete().eq('log_id', id);
  const { error } = await supabase.from('workout_logs').delete().eq('id', id);
  if (error) return handleError(res, error);
  res.json({ deleted: id });
});

// ========== 身体围度 ==========
app.get('/api/body_measurements', requireDb, async (req, res) => {
  const { data, error } = await supabase
    .from('body_measurements')
    .select('*')
    .order('date', { ascending: true });
  if (error) return handleError(res, error);
  res.json(data);
});

app.post('/api/body_measurements', requireDb, async (req, res) => {
  const { date, chest, waist, hip, arm, thigh } = req.body;
  if (!date) return res.status(400).json({ error: '日期必填' });
  const { data, error } = await supabase
    .from('body_measurements')
    .upsert([{ date, chest, waist, hip, arm, thigh }], { onConflict: 'date' })
    .select();
  if (error) return handleError(res, error);
  res.json(data[0]);
});

app.delete('/api/body_measurements/:date', requireDb, async (req, res) => {
  const { date } = req.params;
  const { error } = await supabase.from('body_measurements').delete().eq('date', date);
  if (error) return handleError(res, error);
  res.json({ deleted: date });
});

// ========== AI 建议 ==========
app.get('/api/advice', requireDb, async (req, res) => {
  const { data: weightData } = await supabase
    .from('weight_records')
    .select('weight')
    .order('recorded_date', { ascending: true });
  let weightAdvice = '';
  if (weightData && weightData.length >= 2) {
    const first = weightData[0].weight;
    const last = weightData[weightData.length - 1].weight;
    const trend = last - first;
    if (trend < -0.5) weightAdvice = `体重下降 ${Math.abs(trend).toFixed(1)} kg，进展很棒！`;
    else if (trend > 0.5) weightAdvice = `体重上升 ${trend.toFixed(1)} kg，注意饮食和运动。`;
    else weightAdvice = '体重保持稳定，继续坚持。';
  } else weightAdvice = '记录体重后我会给你更精准的建议。';

  const today = new Date().toISOString().slice(0, 10);
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
  const { data: calorieData } = await supabase
    .from('food_records')
    .select('calories, recorded_date')
    .gte('recorded_date', sevenDaysAgo)
    .lte('recorded_date', today);
  const dailyMap = new Map();
  calorieData?.forEach(c => {
    const total = (dailyMap.get(c.recorded_date) || 0) + c.calories;
    dailyMap.set(c.recorded_date, total);
  });
  const totals = Array.from(dailyMap.values());
  const avgCalories = totals.length ? totals.reduce((a, b) => a + b, 0) / totals.length : 0;
  let calorieAdvice = '';
  if (avgCalories > 2500) calorieAdvice = '最近平均热量偏高，建议减少高热量食物。';
  else if (avgCalories < 1500 && avgCalories > 0) calorieAdvice = '热量摄入偏低，注意保证营养。';
  else if (avgCalories > 0) calorieAdvice = '热量控制良好，继续保持。';

  const { count, error: wErr } = await supabase
    .from('workout_logs')
    .select('*', { count: 'exact', head: true })
    .gte('log_date', sevenDaysAgo)
    .lte('log_date', today);
  let workoutAdvice = '';
  const trainingCount = count || 0;
  if (trainingCount >= 5) workoutAdvice = '训练频率很高，注意休息恢复。';
  else if (trainingCount >= 3) workoutAdvice = '训练频率不错，继续坚持！';
  else if (trainingCount > 0) workoutAdvice = '训练次数较少，可以增加运动。';
  else workoutAdvice = '还没有训练记录，开始行动吧！';

  let fullAdvice = weightAdvice;
  if (calorieAdvice) fullAdvice += ' ' + calorieAdvice;
  if (workoutAdvice) fullAdvice += ' ' + workoutAdvice;
  res.json({ advice: fullAdvice });
});

app.listen(port, () => {
  console.log(`后端服务运行在 http://localhost:${port}`);
});
