import './theme.css';
import './rvmp.css';
import './components.css';
import './teams.css';
import './battle.css';
import './gbl.css';
import './home.css';
import './menu.css';

import { QueryClientProvider } from '@tanstack/react-query';
import { lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';

import Shell from './components/Shell';
import { BestBuddyProvider } from './contexts/best-buddy-context';
import { LanguageProvider } from './contexts/language-context';
import { RaidMetricProvider } from './contexts/raid-metric-context';
import { RelevanceSetsProvider } from './contexts/relevance-context';
import { SeenEventsProvider } from './contexts/seen-events-context';
import { ThemeProvider } from './contexts/theme-context';
import { VisibleLeaguesProvider } from './contexts/visible-leagues-context';
import { useStartupLogo } from './hooks/useStartupLogo';
import About from './routes/About';
import Calendar from './routes/Calendar';
import Home from './routes/Home';
import MassDelete from './routes/MassDelete';
import MoveDetail from './routes/MoveDetail';
import Moves from './routes/Moves';
import Placeholder from './routes/Placeholder';
import PokemonDetail from './routes/PokemonDetail';
import Rankings from './routes/Rankings';
import Types from './routes/Types';
import { queryClient } from './utils/query-client';
import { holdLogoFor } from './utils/startup-logo';

// The Teams view carries its own battle-simulator glue and a lot of chart code; nothing else
// needs it, so it loads on first visit instead of weighing down every page.
const Teams = lazy(() => holdLogoFor(import('./routes/Teams')));

// Server state (the dex-server JSON feeds) lives in TanStack Query — see src/queries/.
// Only genuine client state keeps a Context provider here. Everything is scoped
// under the `.rvmp` root class (see Shell) — one self-contained stylesheet.
const App = () => {
	const { t } = useTranslation(['common']);
	useStartupLogo();
	return (
		<QueryClientProvider client={queryClient}>
			<ThemeProvider>
				<RaidMetricProvider>
					<RelevanceSetsProvider>
						<BestBuddyProvider>
							<VisibleLeaguesProvider>
								<LanguageProvider>
									<SeenEventsProvider>
										<BrowserRouter>
											<Routes>
												<Route element={<Shell />}>
													<Route index element={<Home />} />
													<Route path='about' element={<About />} />
													<Route path='rankings/:league' element={<Rankings />} />
													<Route path='rankings/:league/:type' element={<Rankings />} />
													<Route path='pokemon/:speciesId' element={<PokemonDetail />} />
													<Route path='pokemon/:speciesId/:tab' element={<PokemonDetail />} />
													<Route path='calendar' element={<Navigate to='/calendar/events' replace />} />
													<Route path='calendar/:tab' element={<Calendar />} />
													<Route
														path='teams/*'
														element={
															<Suspense
																fallback={
																	<div className='r-tm-loading'>
																		<span className='r-spinner' aria-hidden='true' />
																	</div>
																}
															>
																<Teams />
															</Suspense>
														}
													/>
													<Route path='moves' element={<Moves />} />
													<Route path='move/:moveId' element={<MoveDetail />} />
													<Route path='types' element={<Types />} />
													<Route
														path='search-strings'
														element={<Navigate to='/search-strings/non-meta-relevant' replace />}
													/>
													<Route path='search-strings/:tab' element={<MassDelete />} />
													{/* Old URLs, kept working for anyone with a bookmark or shared link. */}
													<Route path='trash' element={<Navigate to='/search-strings/non-meta-relevant' replace />} />
													<Route path='tools' element={<Placeholder title={t('common:placeholder.toolsTitle')} />} />
													<Route path='*' element={<Navigate to='/' replace />} />
												</Route>
											</Routes>
										</BrowserRouter>
									</SeenEventsProvider>
								</LanguageProvider>
							</VisibleLeaguesProvider>
						</BestBuddyProvider>
					</RelevanceSetsProvider>
				</RaidMetricProvider>
			</ThemeProvider>
		</QueryClientProvider>
	);
};

export default App;
