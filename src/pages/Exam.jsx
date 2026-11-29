import { useEffect, useState } from 'react';
import { api } from '@/api/apiClient';
import { SUBJECTS } from '@/data/subjects';
import { currentTerm } from '@/lib/launch';
import ExamIntro from '@/components/exam/ExamIntro';
import ExamRunner from '@/components/exam/ExamRunner';
import ExamResults from '@/components/exam/ExamResults';
import { buildExam } from '@/data/examBank';
import { useAuth } from '@/lib/AuthContext';
import { parseNum, isClose } from '@/lib/check';
import { saveExamResult, awardXP } from '@/lib/progress';

export default function Exam() {
  const { user, checkUserAuth } = useAuth();
  const [stage, setStage] = useState('intro');
  const [config, setConfig] = useState({ minutes: 25, questions: [], format: null });
  const [result, setResult] = useState(null);
  // Formato del profe de cada materia ("mi parcial"), para simular sus condiciones.
  const [formats, setFormats] = useState({});
  useEffect(() => {
    if (!user || user.is_guest) return;
    api.catedra.myCourses(currentTerm())
      .then((courses) => setFormats(Object.fromEntries(courses.filter((c) => c.format).map((c) => [c.subject_id, c.format]))))
      .catch(() => {});
  }, [user]);
  const formatFor = (subjectName) => formats[SUBJECTS.find((s) => s.name === subjectName)?.id] || null;

  const start = (minutes, count, subject) => {
    setConfig({ minutes, questions: buildExam(count, subject), format: formatFor(subject) });
    setStage('run');
  };

  const finish = async (answers, timeUsed) => {
    setResult({ answers, timeUsed });
    setStage('done');
    window.scrollTo(0, 0);
    const correct = config.questions.filter((q, i) => isClose(parseNum(answers[i]), q.answer, 0.02)).length;
    if (user) {
      try {
        await saveExamResult({
          score_pct: Math.round((correct / config.questions.length) * 100),
          correct,
          total: config.questions.length,
          duration_sec: timeUsed,
          detail: { subject: config.questions[0]?.subject, areas: config.questions.map((q) => q.area) },
        });
        await awardXP('exam', { correct, total: config.questions.length });
        await checkUserAuth();
      } catch (e) { console.error(e); }
    }
  };

  if (stage === 'run') return <ExamRunner questions={config.questions} minutes={config.minutes} onFinish={finish} format={config.format} />;
  if (stage === 'done') return <ExamResults questions={config.questions} answers={result.answers} timeUsed={result.timeUsed} onRetry={() => setStage('intro')} />;
  return <ExamIntro onStart={start} formatFor={formatFor} />;
}