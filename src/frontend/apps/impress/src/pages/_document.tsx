import Document, {
  DocumentContext,
  Head,
  Html,
  Main,
  NextScript,
} from 'next/document';

import { COLOR_SCHEME_SCRIPT_PATH } from '../cunningham/colorScheme';
import { fallbackLng } from '../i18n/config';

class MyDocument extends Document<{ locale: string }> {
  static async getInitialProps(ctx: DocumentContext) {
    const initialProps = await Document.getInitialProps(ctx);
    return {
      ...initialProps,
      locale: ctx.locale || fallbackLng,
    };
  }

  render() {
    return (
      <Html lang={this.props.locale}>
        <Head>
          {/* Blocking on purpose: it must run before the first paint */}
          <script src={COLOR_SCHEME_SCRIPT_PATH} />
        </Head>
        <body>
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}

export default MyDocument;
