import type { Metadata } from 'next'
import { AudioLines, Eye, Fingerprint, Heart, Megaphone, Mic, PersonStanding, ScanFace, ScanText, Smile, Sparkles } from 'lucide-react'
import { LegalCardPage, type LegalCard } from '@/components/legal/LegalCardPage'
import { EmailLink } from '@/components/ui/email-link'

export const metadata: Metadata = {
  title: 'Credits — Shortcut',
  description: 'The open-source models and tools behind Shortcut’s Sub-edit, and their licences.',
}

// Sub-edit (the editor's Sub-edit, the clip board's button and Make my clips) reads each clip on our servers with
// free, open-source models (backend src/python/subedit_reader; their sources are pinned with checksums in the
// backend's Dockerfile). Their authors are named here, open without signing in. WeSpeaker's model is CC BY 4.0,
// which asks for this credit; the others (MIT, Apache-2.0) are credited too. Licences checked from each project's
// own licence file on 2026-12-27. A model added to the reader or taken out of it changes this page too.
const UPDATED = 'December 27, 2026'

const link = (href: string, text: string) => <a href={href} target="_blank" rel="noopener noreferrer">{text}</a>
const MIT = link('https://opensource.org/license/mit', 'MIT License')
const APACHE = link('https://www.apache.org/licenses/LICENSE-2.0', 'Apache License 2.0')

const CARDS: LegalCard[] = [
  {
    icon: Sparkles,
    title: 'How Sub-edit Works',
    body: <>Sub-edit finds everyone in a clip, works out who is talking, and frames the clip for vertical video. It reads the clip on our own servers with the open-source models below; your videos are not sent to their authors. The way it plans each shot comes from the Shortcut iPhone app, built by our team.</>,
  },
  {
    icon: ScanFace,
    title: 'YuNet — Finding Faces',
    body: <>Face detection by Shiqi Yu and contributors, from the {link('https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet', 'OpenCV Model Zoo')}. Used under the {MIT}.</>,
  },
  {
    icon: Fingerprint,
    title: 'SFace — Telling People Apart',
    body: <>Face recognition from the {link('https://github.com/opencv/opencv_zoo/tree/main/models/face_recognition_sface', 'OpenCV Model Zoo')} (Zhong et al., “SFace: Sigmoid-Constrained Hypersphere Loss for Robust Face Recognition”). Used under the {APACHE}.</>,
  },
  {
    icon: Smile,
    title: 'MediaPipe Face Landmarker — Mouths, Eyes and Smiles',
    body: <>Face landmarks from Google’s {link('https://github.com/google-ai-edge/mediapipe', 'MediaPipe')}. Used under the {APACHE}.</>,
  },
  {
    icon: Mic,
    title: 'LR-ASD — Who Is Talking',
    body: <>Active speaker detection by Junhua Liao et al. ({link('https://github.com/Junhua-Liao/LR-ASD', 'LR-ASD')}), turned into ONNX for our servers. Used under the {MIT}, Copyright (c) 2025 Liao Junhua.</>,
  },
  {
    icon: AudioLines,
    title: 'WeSpeaker — Whose Voice It Is',
    body: <>The speaker model {link('https://huggingface.co/Wespeaker/wespeaker-voxceleb-resnet34-LM', 'wespeaker-voxceleb-resnet34-LM')} from the {link('https://github.com/wenet-e2e/wespeaker', 'WeSpeaker')} project (code under the {APACHE}), trained on the {link('https://www.robots.ox.ac.uk/~vgg/data/voxceleb/', 'VoxCeleb')} dataset (Nagrani, Chung, Zisserman et al.). The model is licensed under {link('https://creativecommons.org/licenses/by/4.0/', 'Creative Commons Attribution 4.0 International (CC BY 4.0)')} and used unchanged.</>,
  },
  {
    icon: PersonStanding,
    title: 'RTMO and YOLOX — Bodies and Hands',
    body: <>Pose and person detection models from OpenMMLab’s {link('https://github.com/open-mmlab/mmpose', 'MMPose')} (RTMO-s, YOLOX-nano), run with {link('https://github.com/Tau-J/rtmlib', 'rtmlib')}. Used under the {APACHE}.</>,
  },
  {
    icon: Megaphone,
    title: 'YAMNet — Applause and Laughter',
    body: <>Sound classification by Google ({link('https://github.com/tensorflow/models/tree/master/research/audioset/yamnet', 'YAMNet')}), run with MediaPipe. Used under the {APACHE}.</>,
  },
  {
    icon: ScanText,
    title: 'RapidOCR — Text on Screen',
    body: <>Text detection from {link('https://github.com/RapidAI/RapidOCR', 'RapidOCR')}, with models from {link('https://github.com/PaddlePaddle/PaddleOCR', 'PaddleOCR')}. Used under the {APACHE}.</>,
  },
  {
    icon: Eye,
    title: 'UNISAL — Where the Eye Goes',
    body: <>Visual saliency by Richard Droste, Jianbo Jiao and J. Alison Noble ({link('https://github.com/rdroste/unisal', 'UNISAL')}, “Unified Image and Video Saliency Modeling”), turned into ONNX for our servers. Used under the {APACHE}.</>,
  },
  {
    icon: Heart,
    title: 'Thank You',
    body: <>We are grateful to everyone who builds and shares these projects. If you are an author and something here is wrong or missing, write to us at <EmailLink /> and we will put it right.</>,
  },
]

export default function CreditsPage() {
  return <LegalCardPage badge="Open Source" badgeIcon={Sparkles} title="Credits" updated={UPDATED} cards={CARDS} numbered={false} />
}
