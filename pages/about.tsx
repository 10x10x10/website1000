import About from '@src/components/About'
import Header from '@src/components/Header'
import Footer from '@src/components/Footer'
import { aboutData } from '@src/data'
import { toDescription } from '@src/lib/pageMeta'
import { PageMetadata } from '@src/types/HeadMetadata';

const metadata: PageMetadata  = {
  title: "About",
  description: toDescription(aboutData.intro.descriptions[0]),
};
export const routeMeta = { type: 'about' }

function AboutPage() {
  return (
    <div>


      <Header type="about" />
      <div className="container" >
        <About></About>
      </div>
      <Footer />

    </div>
  )
}

const page = {
  metadata: metadata,
  element: AboutPage,
};

export default page;
